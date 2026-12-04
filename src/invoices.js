// invoices.js: open invoices from Zoho Books. Syncs unpaid + partially paid invoices and customer contacts,
// normalises phone numbers to E.164, caches the result in memory for 10 minutes, and downloads invoice PDFs
// with the right Zoho PDF template (ZOHO_PDF_TEMPLATE_DEFAULT / ZOHO_PDF_TEMPLATE_RULES).

const zoho = require('./zoho');
const history = require('./history');

const CACHE_MS = 10 * 60 * 1000;
const PER_PAGE = 200;
const MAX_PAGES = 20;

// Per-country mobile rule. Countries without a rule accept any valid number as mobile.
const MOBILE_RULES = {
  94: /^\+947\d{8}$/, // Sri Lanka
};

function countryCode() {
  return String(process.env.DEFAULT_COUNTRY_CODE || '94').replace(/\D/g, '') || '94';
}

// ---- Phones -----------------------------------------------------------------------
// Returns "+<digits>" (E.164) or null.
function normalizePhone(raw, cc = countryCode()) {
  if (raw == null) return null;
  const s = String(raw).trim();
  if (!s) return null;
  let digits = s.replace(/\D/g, '');
  if (!digits) return null;
  let international = /^\+/.test(s);
  if (!international && digits.startsWith('00')) {
    digits = digits.slice(2);
    international = true;
  }

  if (international) {
    // "+94-0771234567": drop the trunk 0 after our country code.
    if (digits.startsWith(cc + '0')) digits = cc + digits.slice(cc.length + 1);
  } else if (digits.startsWith('0')) {
    digits = cc + digits.slice(1); // 0771234567 -> 94771234567
  } else if (digits.startsWith(cc) && digits.length >= cc.length + 9) {
    // already has the country code, just no "+"
  } else {
    digits = cc + digits; // 771234567 -> 94771234567
  }

  if (digits.length < 8 || digits.length > 15) return null;
  return '+' + digits;
}

function isMobile(e164, cc = countryCode()) {
  const rule = MOBILE_RULES[cc];
  if (!e164) return false;
  if (!e164.startsWith('+' + cc)) return true; // foreign number: can't tell, allow it
  return rule ? rule.test(e164) : true;
}

// Try mobile, then phone. problem: missing | landline | invalid | null
function phoneInfo(contact) {
  const raws = [contact && contact.mobile, contact && contact.phone].filter((x) => x && String(x).trim());
  if (!raws.length) return { phone: null, problem: 'missing' };
  const normalised = raws.map((r) => normalizePhone(r)).filter(Boolean);
  const mobile = normalised.find((n) => isMobile(n));
  if (mobile) return { phone: mobile, problem: null };
  if (normalised.length) return { phone: normalised[0], problem: 'landline' };
  return { phone: null, problem: 'invalid', raw: String(raws[0]).trim() };
}

// ---- Zoho paging ---------------------------------------------------------------------
async function fetchAll(path, params, listKey) {
  const out = [];
  for (let page = 1; page <= MAX_PAGES; page++) {
    const data = await zoho.request('GET', path, { params: { ...params, page, per_page: PER_PAGE } });
    out.push(...((data && data[listKey]) || []));
    if (!data || !data.page_context || !data.page_context.has_more_page) break;
  }
  return out;
}

function localToday() {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

// ---- Sync + cache -----------------------------------------------------------------------
let cache = null; // {syncedAt, invoices, currency}
let syncing = null;

function sync() {
  if (!syncing) {
    syncing = doSync().finally(() => {
      syncing = null;
    });
  }
  return syncing;
}

async function doSync() {
  const [unpaid, partial, contacts] = await Promise.all([
    fetchAll('/invoices', { status: 'unpaid' }, 'invoices'),
    fetchAll('/invoices', { status: 'partially_paid' }, 'invoices'),
    fetchAll('/contacts', { contact_type: 'customer' }, 'contacts'),
  ]);

  const byContact = new Map(contacts.map((c) => [String(c.contact_id), c]));
  const seen = new Set();
  const today = localToday();
  const currencies = {};
  const invoices = [];

  for (const inv of [...unpaid, ...partial]) {
    const id = String(inv.invoice_id);
    if (seen.has(id)) continue;
    seen.add(id);
    const balance = Number(inv.balance) || 0;
    if (balance <= 0) continue;

    const contact = byContact.get(String(inv.customer_id)) || {};
    const ph = phoneInfo(contact);
    const name = inv.customer_name || contact.contact_name || '';
    const firstName = (contact.first_name || '').trim() || name.trim().split(/\s+/)[0] || '';
    const currency = inv.currency_code || contact.currency_code || '';
    currencies[currency] = (currencies[currency] || 0) + 1;
    const dueDate = inv.due_date || null;

    invoices.push({
      id,
      number: inv.invoice_number,
      customerId: String(inv.customer_id),
      name,
      firstName,
      phone: ph.phone,
      phoneProblem: ph.problem,
      phoneRaw: ph.raw || null,
      amount: balance,
      total: Number(inv.total) || balance,
      currency,
      date: inv.date || null,
      dueDate,
      overdue: inv.status === 'overdue' || Boolean(dueDate && dueDate < today),
      partiallyPaid: inv.status === 'partially_paid' || balance < (Number(inv.total) || balance),
      raw: {
        invoice_number: inv.invoice_number,
        date: inv.date,
        due_date: inv.due_date,
        balance,
        total: Number(inv.total) || balance,
        currency_code: currency,
        customer_name: name,
        template_id: inv.template_id || null,
      },
      contactFirstName: (contact.first_name || '').trim() || null,
    });
  }

  invoices.sort((a, b) => {
    const da = a.dueDate || '9999-99-99';
    const dbb = b.dueDate || '9999-99-99';
    if (da !== dbb) return da < dbb ? -1 : 1;
    return String(a.number).localeCompare(String(b.number), undefined, { numeric: true });
  });

  const currency = Object.entries(currencies).sort((a, b) => b[1] - a[1])[0];
  cache = { syncedAt: new Date().toISOString(), invoices, currency: currency ? currency[0] : '' };
  return cache;
}

function unsentFrom(list) {
  const sent = history.sentInvoiceIds(zoho.currentOrgId());
  return list.filter((i) => !sent.has(i.id));
}

async function getUnsent({ refresh = false } = {}) {
  if (refresh || !cache || Date.now() - Date.parse(cache.syncedAt) > CACHE_MS) await sync();
  return { syncedAt: cache.syncedAt, currency: cache.currency, invoices: unsentFrom(cache.invoices) };
}

// Never calls Zoho (navbar badge). null = not synced yet.
function cachedUnsentCount() {
  return cache ? unsentFrom(cache.invoices).length : null;
}

function getCached(ids) {
  if (!cache) return [];
  const want = new Set(ids.map(String));
  return cache.invoices.filter((i) => want.has(i.id));
}

function forget() {
  cache = null;
}

// What the browser may see.
function publicInvoice(inv) {
  // eslint-disable-next-line no-unused-vars
  const { raw, contactFirstName, customerId, ...rest } = inv;
  return rest;
}

// Fresh copy of one invoice (sender re-check, PDF).
async function getInvoice(id) {
  const data = await zoho.request('GET', `/invoices/${id}`);
  return data && data.invoice;
}

async function getContact(id) {
  const data = await zoho.request('GET', `/contacts/${id}`);
  return data && data.contact;
}

// ---- PDF templates ----------------------------------------------------------------------
function parseRules() {
  return String(process.env.ZOHO_PDF_TEMPLATE_RULES || '')
    .split(';')
    .map((part) => part.trim())
    .filter(Boolean)
    .map((part) => {
      const i = part.indexOf(':');
      return i > 0 ? { prefix: part.slice(0, i).trim(), name: part.slice(i + 1).trim() } : null;
    })
    .filter((r) => r && r.prefix && r.name);
}

// Template name/id configured for this invoice number (or null = leave Zoho's choice).
function templateForInvoice(number) {
  const n = String(number || '').toLowerCase();
  const rule = parseRules().find((r) => n.startsWith(r.prefix.toLowerCase()));
  if (rule) return rule.name;
  return (process.env.ZOHO_PDF_TEMPLATE_DEFAULT || '').trim() || null;
}

let templatesCache = null; // {at, list}
async function listTemplates() {
  if (templatesCache && Date.now() - templatesCache.at < CACHE_MS) return templatesCache.list;
  const data = await zoho.request('GET', '/invoices/templates');
  const list = ((data && data.templates) || []).map((t) => ({ id: String(t.template_id), name: t.template_name }));
  templatesCache = { at: Date.now(), list };
  return list;
}

const squash = (s) => String(s || '').toLowerCase().replace(/\s+/g, '');

function matchTemplate(wanted, list) {
  const w = String(wanted).trim();
  const found =
    list.find((t) => t.id === w) ||
    list.find((t) => t.name === w) ||
    list.find((t) => squash(t.name) === squash(w));
  if (!found) {
    const names = list.map((t) => `"${t.name}"`).join(', ') || 'none';
    throw new zoho.ZohoError(`PDF template "${w}" was not found in Zoho Books. Available templates: ${names}.`);
  }
  return found;
}

function scopeHint(err) {
  if (err && (err.httpStatus === 401 || err.httpStatus === 403 || err.zohoCode === 57)) {
    return new zoho.ZohoError(
      'Zoho did not allow the portal to update the invoice template. Disconnect and Reconnect Zoho Books in Settings to grant the invoice UPDATE permission.',
      { status: 403 }
    );
  }
  return err;
}

// Returns a Buffer with the invoice PDF. opts.templateId (chosen in the send window) overrides
// the configured default/rules for this download.
async function fetchPdf(invoiceOrId, opts = {}) {
  const invoice = typeof invoiceOrId === 'object' && invoiceOrId ? invoiceOrId : await getInvoice(invoiceOrId);
  if (!invoice) throw new zoho.ZohoError('Invoice not found in Zoho Books.', { status: 404 });
  const id = String(invoice.invoice_id);
  const wanted = opts.templateId ? String(opts.templateId) : templateForInvoice(invoice.invoice_number);

  if (wanted) {
    const tpl = matchTemplate(wanted, await listTemplates());
    if (String(invoice.template_id || '') !== tpl.id) {
      try {
        await zoho.request('PUT', `/invoices/${id}/templates/${tpl.id}`);
      } catch (err) {
        if (err.httpStatus === 401 || err.httpStatus === 403 || err.zohoCode === 57) throw scopeHint(err);
        try {
          await zoho.request('PUT', `/invoices/${id}`, { data: { template_id: tpl.id } });
        } catch (err2) {
          throw scopeHint(err2);
        }
      }
    }
  }

  const data = await zoho.request('GET', `/invoices/${id}`, { params: { accept: 'pdf' }, responseType: 'arraybuffer' });
  const buf = Buffer.from(data);
  if (buf.slice(0, 4).toString() !== '%PDF') throw new zoho.ZohoError('Zoho Books did not return a PDF for this invoice.');
  return buf;
}

// For Settings: configured template names vs what exists in Zoho.
async function templateDiagnostics() {
  const configured = { default: (process.env.ZOHO_PDF_TEMPLATE_DEFAULT || '').trim() || null, rules: parseRules() };
  const wanted = [];
  if (configured.default) wanted.push({ label: 'Default', name: configured.default });
  for (const r of configured.rules) wanted.push({ label: `Invoices starting "${r.prefix}"`, name: r.name });

  let list;
  try {
    list = await listTemplates();
  } catch (err) {
    return { configured, templates: [], checks: wanted.map((w) => ({ ...w, matched: null })), error: zoho.describe(err) };
  }
  const checks = wanted.map((w) => {
    try {
      return { ...w, matched: matchTemplate(w.name, list).name, error: null };
    } catch (err) {
      return { ...w, matched: null, error: err.message };
    }
  });
  return { configured, templates: list.map((t) => t.name), list, checks, error: null };
}

// Validates a template id chosen in the send window. Returns {id, name}.
async function checkTemplateChoice(templateId) {
  const id = String(templateId || '');
  if (!/^\d{1,30}$/.test(id)) throw new zoho.ZohoError('Invalid PDF template.', { status: 400 });
  const found = (await listTemplates()).find((t) => t.id === id);
  if (!found) throw new zoho.ZohoError('That PDF template no longer exists in Zoho Books. Choose another one.', { status: 400 });
  return found;
}

module.exports = {
  normalizePhone, isMobile, phoneInfo, fetchAll,
  sync, getUnsent, cachedUnsentCount, getCached, forget, publicInvoice, getInvoice, getContact,
  templateForInvoice, listTemplates, matchTemplate, fetchPdf, templateDiagnostics, checkTemplateChoice,
};
