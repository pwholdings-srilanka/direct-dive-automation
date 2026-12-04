// sender.js: send jobs. Sends selected invoices on WhatsApp one at a time (PDF + caption) with a random
// pause between messages, live progress for subscribers (SSE), Stop, test mode and delivery receipts.
// Safety: test mode unless SEND_MODE is exactly "live"; one job at a time; max 100 invoices per job;
// every invoice is re-read from Zoho right before it is sent; no retries inside a job.

const crypto = require('crypto');
const history = require('./history');
const invoices = require('./invoices');
const template = require('./template');
const whatsapp = require('./whatsapp');
const zoho = require('./zoho');

const MAX_PER_JOB = 100;
const KEEP_RUNTIME_MS = 10 * 60 * 1000;

class SendError extends Error {
  constructor(message, status = 400) {
    super(message);
    this.name = 'SendError';
    this.status = status;
  }
}

function config() {
  const mode = String(process.env.SEND_MODE || '').trim() === 'live' ? 'live' : 'test';
  const min = Math.max(2, Number(process.env.SEND_DELAY_MIN) || 5);
  const max = Math.max(min, Number(process.env.SEND_DELAY_MAX) || 9);
  return {
    mode,
    testMode: mode !== 'live',
    testPhone: invoices.normalizePhone(process.env.TEST_PHONE || ''),
    delayMin: min,
    delayMax: max,
  };
}

// null/empty -> the saved template; otherwise validate and use it for this job only.
function messageText(custom) {
  if (custom == null || custom === '') return template.get().text;
  if (typeof custom !== 'string') throw new SendError('The message must be text.');
  const err = template.validate(custom);
  if (err) throw new SendError(err);
  return custom.replace(/\r\n?/g, '\n');
}

const runtimes = new Map(); // jobId -> runtime
let activeJobId = null; // also set to 'starting' while start() is preparing

function activeJob() {
  return activeJobId && activeJobId !== 'starting' ? activeJobId : null;
}

function snapshotOf(rt) {
  const done = rt.items.filter((i) => !['queued', 'sending'].includes(i.status)).length;
  const ok = rt.items.filter((i) => ['sent', 'delivered', 'read'].includes(i.status)).length;
  const failed = rt.items.filter((i) => i.status === 'failed').length;
  return {
    id: rt.id,
    running: rt.running,
    stopping: rt.stopping,
    stopped: rt.stopped,
    finished: rt.finished,
    testMode: rt.testMode,
    total: rt.items.length,
    done,
    ok,
    failed,
    items: rt.items.map((i) => ({
      invoiceId: i.invoiceId,
      number: i.number,
      name: i.name,
      phone: i.phone,
      amount: i.amount,
      currency: i.currency,
      status: i.status,
      error: i.error,
    })),
  };
}

// Snapshot from memory, or rebuilt from the database for older jobs.
function snapshot(jobId) {
  const rt = runtimes.get(jobId);
  if (rt) return snapshotOf(rt);
  const job = history.getJob(jobId);
  if (!job) return null;
  return snapshotOf({
    id: job.id,
    running: false,
    stopping: false,
    stopped: Boolean(job.stopped),
    finished: Boolean(job.finished_at),
    testMode: Boolean(job.test_mode),
    items: job.sends.map((s) => ({
      invoiceId: s.invoice_id,
      number: s.invoice_number,
      name: s.customer_name,
      phone: s.phone,
      amount: s.amount,
      currency: s.currency,
      status: s.status,
      error: s.error,
    })),
  });
}

function emit(rt) {
  const snap = snapshotOf(rt);
  for (const fn of rt.listeners) {
    try {
      fn(snap);
    } catch {
      /* a broken listener must not stop sending */
    }
  }
}

function subscribe(jobId, fn) {
  const rt = runtimes.get(jobId);
  if (!rt) return () => {};
  rt.listeners.add(fn);
  return () => rt.listeners.delete(fn);
}

function stop(jobId) {
  const rt = runtimes.get(jobId);
  if (!rt) return snapshot(jobId);
  if (rt.running && !rt.stopping) {
    rt.stopping = true;
    emit(rt);
  }
  return snapshotOf(rt);
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

// Random pause, checking for Stop every 250 ms.
async function pause(rt, cfg) {
  const ms = Math.round((cfg.delayMin + Math.random() * (cfg.delayMax - cfg.delayMin)) * 1000);
  const end = Date.now() + ms;
  while (Date.now() < end && !rt.stopping) await sleep(Math.min(250, end - Date.now()));
}

function failMessage(err) {
  if (err instanceof zoho.ZohoError) return ('Zoho: ' + zoho.describe(err)).slice(0, 300);
  return String((err && err.message) || 'Unknown error').slice(0, 300);
}

async function start({ invoiceIds, resend, text, pdfTemplateId } = {}) {
  if (activeJobId) throw new SendError('Another send is already running. Wait for it to finish, or stop it first.', 409);
  activeJobId = 'starting';
  try {
    const cfg = config();
    if (cfg.testMode && !cfg.testPhone)
      throw new SendError("Test mode is on, but TEST_PHONE isn't a valid phone number. Set it in the environment variables and restart the portal.");
    if (whatsapp.status().status !== 'connected')
      throw new SendError("WhatsApp isn't connected. Link it in Settings, then try again.", 409);
    if (!zoho.isConnected()) throw new SendError("Zoho Books isn't connected. Connect it in Settings, then try again.", 409);
    const orgId = zoho.currentOrgId(); // every send is recorded under the connected organization

    if (!Array.isArray(invoiceIds)) throw new SendError('Choose at least one invoice.');
    const ids = [...new Set(invoiceIds.map((x) => String(x).trim()))];
    if (!ids.length) throw new SendError('Choose at least one invoice.');
    if (ids.some((x) => !/^\d{1,30}$/.test(x))) throw new SendError('Invalid invoice id.');
    if (ids.length > MAX_PER_JOB) throw new SendError(`You can send at most ${MAX_PER_JOB} invoices at once.`);

    const body = messageText(text);

    // Optional PDF template chosen in the confirm window (for this send only).
    let pdfTemplate = null;
    if (pdfTemplateId != null && pdfTemplateId !== '') {
      try {
        pdfTemplate = await invoices.checkTemplateChoice(pdfTemplateId);
      } catch (err) {
        throw new SendError(err.status === 400 ? err.message : zoho.describe(err), err.status === 400 ? 400 : 502);
      }
    }

    let found = invoices.getCached(ids);
    if (found.length < ids.length) {
      await invoices.sync();
      found = invoices.getCached(ids);
    }
    const foundIds = new Set(found.map((i) => i.id));
    const notFound = ids.filter((x) => !foundIds.has(x));

    let list = ids.map((x) => found.find((i) => i.id === x)).filter(Boolean);
    let alreadySent = 0;
    if (!resend && !cfg.testMode) {
      const sent = history.sentInvoiceIds(orgId);
      const before = list.length;
      list = list.filter((i) => !sent.has(i.id));
      alreadySent = before - list.length;
    }
    const before = list.length;
    list = list.filter((i) => i.phone && !i.phoneProblem);
    const noPhone = before - list.length;

    if (!list.length) {
      const why = [];
      if (notFound.length) why.push(`${notFound.length} no longer open in Zoho`);
      if (alreadySent) why.push(`${alreadySent} already sent`);
      if (noPhone) why.push(`${noPhone} without a mobile number`);
      throw new SendError(`Nothing to send${why.length ? ': ' + why.join(', ') : ''}.`);
    }

    const jobId = crypto.randomUUID();
    history.createJob(jobId, list.length, cfg.testMode, orgId);
    const items = list.map((inv) => {
      const phone = cfg.testMode ? cfg.testPhone : inv.phone;
      const rowId = history.addSend({
        job_id: jobId,
        org_id: orgId,
        invoice_id: inv.id,
        invoice_number: inv.number,
        customer_id: inv.customerId,
        customer_name: inv.name,
        phone,
        amount: inv.amount,
        currency: inv.currency,
        due_date: inv.dueDate,
        test_mode: cfg.testMode,
      });
      return {
        rowId,
        invoiceId: inv.id,
        number: inv.number,
        name: inv.name,
        phone,
        realPhone: inv.phone,
        amount: inv.amount,
        currency: inv.currency,
        status: 'queued',
        error: null,
        waMessageId: null,
      };
    });

    const rt = {
      id: jobId,
      testMode: cfg.testMode,
      items,
      running: true,
      stopping: false,
      stopped: false,
      finished: false,
      listeners: new Set(),
    };
    runtimes.set(jobId, rt);
    activeJobId = jobId;

    rt.pdfTemplate = pdfTemplate;
    run(rt, list, cfg, body).catch((err) => console.error('Send job crashed:', err.message));
    return { jobId, skipped: { noPhone, notFound: notFound.length, alreadySent } };
  } catch (err) {
    if (activeJobId === 'starting') activeJobId = null;
    if (err instanceof zoho.ZohoError) throw new SendError(zoho.describe(err), 502);
    throw err;
  }
}

function setItem(rt, item, status, extra = {}) {
  item.status = status;
  if ('error' in extra) item.error = extra.error;
  if (extra.waMessageId) item.waMessageId = extra.waMessageId;
  history.setStatus(item.rowId, status, extra);
  emit(rt);
}

async function run(rt, list, cfg, body) {
  try {
    for (let i = 0; i < list.length; i++) {
      if (rt.stopping) break;
      const item = rt.items[i];
      const inv = list[i];

      const sock = await whatsapp.waitForConnection(60000);
      if (!sock) {
        for (let j = i; j < rt.items.length; j++) {
          if (rt.items[j].status === 'queued') setItem(rt, rt.items[j], 'failed', { error: 'WhatsApp disconnected while sending' });
        }
        break;
      }

      setItem(rt, item, 'sending', { error: null });
      try {
        // 1. Re-check the invoice in Zoho right before sending.
        const fresh = await invoices.getInvoice(inv.id);
        if (!fresh) throw new SendError('This invoice no longer exists in Zoho Books.');
        const st = String(fresh.status || '').toLowerCase();
        const balance = Number(fresh.balance) || 0;
        if (st === 'paid' || balance <= 0) throw new SendError('Skipped: this invoice is already paid in Zoho Books.');
        if (st === 'void' || st === 'draft') throw new SendError(`Skipped: this invoice is ${st} in Zoho Books.`);

        // 2. Render the text.
        let text = template.render(body, template.valuesFor(fresh, inv.contactFirstName ? { first_name: inv.contactFirstName } : null));
        if (cfg.testMode) text = `🧪 TEST — meant for ${inv.name} (${inv.phone})\n\n${text}`;

        // 3. PDF with the right template.
        const pdf = await invoices.fetchPdf(fresh, rt.pdfTemplate ? { templateId: rt.pdfTemplate.id } : {});

        // 4. Is the number on WhatsApp?
        const digits = String(item.phone).replace(/\D/g, '');
        const [check] = (await sock.onWhatsApp(digits)) || [];
        if (!check || !check.exists) throw new SendError('This number is not on WhatsApp.');

        // 5. Send the document with the caption.
        const sent = await sock.sendMessage(check.jid, {
          document: pdf,
          mimetype: 'application/pdf',
          fileName: `${fresh.invoice_number || inv.number}.pdf`,
          caption: text,
        });

        // 6. Save the status and the exact text sent.
        setItem(rt, item, 'sent', {
          error: null,
          waMessageId: sent && sent.key && sent.key.id,
          message: text,
          amount: balance,
        });
      } catch (err) {
        setItem(rt, item, 'failed', { error: failMessage(err) });
      }

      if (i < list.length - 1 && !rt.stopping) await pause(rt, cfg);
    }
  } finally {
    if (rt.stopping) {
      history.removeQueued(rt.id);
      rt.items = rt.items.filter((x) => x.status !== 'queued');
      rt.stopped = true;
    }
    history.finishJob(rt.id, rt.stopped);
    rt.running = false;
    rt.stopping = false;
    rt.finished = true;
    if (activeJobId === rt.id) activeJobId = null;
    emit(rt);
    setTimeout(() => runtimes.delete(rt.id), KEEP_RUNTIME_MS).unref();
  }
}

// Preview for the confirm window: cached invoice only, no Zoho call.
function preview(invoiceId, custom) {
  const id = String(invoiceId || '');
  if (!/^\d{1,30}$/.test(id)) throw new SendError('Invalid invoice id.');
  const inv = invoices.getCached([id])[0];
  if (!inv) throw new SendError('This invoice is not in the list any more. Sync from Zoho and try again.', 404);
  const raw = custom == null || custom === '' ? template.get().text : custom;
  if (typeof raw !== 'string') throw new SendError('The message must be text.');
  const err = template.validate(raw);
  if (err) throw new SendError(err);
  let text = template.render(raw, template.valuesFor(inv.raw, inv.contactFirstName ? { first_name: inv.contactFirstName } : null));
  if (config().testMode) text = `🧪 TEST — meant for ${inv.name} (${inv.phone})\n\n${text}`;
  return { text, template: raw, fileName: `${inv.number}.pdf`, name: inv.name };
}

// Delivery receipts -> history -> open progress windows.
whatsapp.events.on('receipt', ({ waMessageId, status }) => {
  const changed = history.applyReceipt(waMessageId, status);
  for (const c of changed) {
    const rt = runtimes.get(c.jobId);
    if (!rt) continue;
    const item = rt.items.find((x) => x.rowId === c.id);
    if (item) {
      item.status = c.status;
      emit(rt);
    }
  }
});

module.exports = { SendError, MAX_PER_JOB, config, messageText, start, stop, subscribe, snapshot, preview, activeJob };
