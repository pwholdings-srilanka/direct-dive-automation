require('dotenv').config();
// server.js: Express app for the Direct Drive WhatsApp Invoice Portal.
// Validates config, sets up sessions, the passcode login gate, pages and all /api routes
// (Zoho, WhatsApp, invoices, template, sending, history, dashboard).

const path = require('path');
const crypto = require('crypto');
const express = require('express');
const session = require('express-session');
const SQLiteStore = require('./session-store');
const zoho = require('./zoho');
const whatsapp = require('./whatsapp');
const history = require('./history');
const invoices = require('./invoices');
const template = require('./template');
const sender = require('./sender');

// ---- Config validation ----------------------------------------------------
const PASSCODE = process.env.PORTAL_PASSCODE || '';
const SESSION_SECRET = process.env.SESSION_SECRET || '';

if (!/^\d{6}$/.test(PASSCODE)) {
  console.error('ERROR: PORTAL_PASSCODE must be exactly 6 digits. Set it in .env (or cPanel environment variables).');
  process.exit(1);
}
if (!SESSION_SECRET.trim()) {
  console.error('ERROR: SESSION_SECRET is missing. Set a long random string in .env (or cPanel environment variables).');
  process.exit(1);
}

const PUBLIC_DIR = path.join(__dirname, '..', 'public');
const SESSION_MAX_AGE_MS = 8 * 60 * 60 * 1000;

const app = express();
app.set('trust proxy', 1); // behind cPanel/Passenger proxy: real client IP + HTTPS detection
app.disable('x-powered-by');

app.use(express.json({ limit: '100kb' }));
app.use(express.urlencoded({ extended: false, limit: '100kb' }));

app.use(
  session({
    store: new SQLiteStore(),
    secret: SESSION_SECRET,
    resave: false,
    saveUninitialized: false,
    cookie: {
      httpOnly: true,
      sameSite: 'lax',
      secure: 'auto',
      maxAge: SESSION_MAX_AGE_MS,
    },
  })
);

// ---- Public routes --------------------------------------------------------
// Only these folders are public; the project root and src/ are never served.
app.use('/css', express.static(path.join(PUBLIC_DIR, 'css')));
app.use('/js', express.static(path.join(PUBLIC_DIR, 'js')));
app.use('/img', express.static(path.join(PUBLIC_DIR, 'img')));

app.get('/health', (req, res) => res.json({ ok: true }));

// Pages behind the login must never be cached, so Back after logout can't show them.
function noStore(res) {
  res.set('Cache-Control', 'no-store');
}

app.get('/login', (req, res) => {
  if (req.session.loggedIn) return res.redirect('/');
  noStore(res);
  res.sendFile(path.join(PUBLIC_DIR, 'login.html'));
});

// ---- Brute-force guard (per IP, in memory) --------------------------------
const MAX_ATTEMPTS = 5;
const LOCK_MS = 15 * 60 * 1000;
const attempts = new Map(); // ip -> { count, lockedUntil }

function lockMinutesLeft(entry) {
  return Math.max(1, Math.ceil((entry.lockedUntil - Date.now()) / 60000));
}

// Drop stale entries now and then so the map can't grow forever.
setInterval(() => {
  const now = Date.now();
  for (const [ip, entry] of attempts) {
    if (entry.lockedUntil && entry.lockedUntil <= now) attempts.delete(ip);
  }
}, 10 * 60 * 1000).unref();

function passcodeMatches(input) {
  const a = Buffer.from(String(input));
  const b = Buffer.from(PASSCODE);
  // Same length is guaranteed by the format check, but guard anyway.
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

app.post('/login', (req, res) => {
  const ip = req.ip || 'unknown';
  let entry = attempts.get(ip);

  if (entry && entry.lockedUntil) {
    if (entry.lockedUntil > Date.now()) {
      return res.status(429).json({ error: 'locked', minutes: lockMinutesLeft(entry) });
    }
    attempts.delete(ip); // lock expired
    entry = undefined;
  }

  const passcode = req.body && typeof req.body.passcode === 'string' ? req.body.passcode : '';
  const ok = /^\d{6}$/.test(passcode) && passcodeMatches(passcode);

  if (!ok) {
    entry = entry || { count: 0, lockedUntil: 0 };
    entry.count += 1;
    if (entry.count >= MAX_ATTEMPTS) {
      entry.lockedUntil = Date.now() + LOCK_MS;
      attempts.set(ip, entry);
      return res.status(429).json({ error: 'locked', minutes: lockMinutesLeft(entry) });
    }
    attempts.set(ip, entry);
    return res.status(401).json({ error: 'invalid', attemptsLeft: MAX_ATTEMPTS - entry.count });
  }

  attempts.delete(ip);
  req.session.regenerate((err) => {
    if (err) return res.status(500).json({ error: 'session' });
    req.session.loggedIn = true;
    req.session.save((saveErr) => {
      if (saveErr) return res.status(500).json({ error: 'session' });
      res.json({ ok: true });
    });
  });
});

app.post('/logout', (req, res) => {
  req.session.destroy(() => {
    res.clearCookie('connect.sid');
    res.redirect('/login');
  });
});

// ---- Login gate: everything below needs a session -------------------------
function requireLogin(req, res, next) {
  if (req.session && req.session.loggedIn) return next();
  if (req.path.startsWith('/api/')) return res.status(401).json({ error: 'unauthorized' });
  return res.redirect('/login');
}
app.use(requireLogin);

// ---- Pages ----------------------------------------------------------------
const PAGES = {
  '/': 'index.html',
  '/unsent': 'unsent.html',
  '/sent': 'sent.html',
  '/settings': 'settings.html',
};
for (const [route, file] of Object.entries(PAGES)) {
  app.get(route, (req, res) => {
    noStore(res);
    res.sendFile(path.join(PUBLIC_DIR, file));
  });
}

// ---- Helpers ------------------------------------------------------------------
const isId = (v) => /^\d{1,30}$/.test(String(v || ''));
const isUuid = (v) => /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(String(v || ''));

function zohoFailure(res, err) {
  if (!(err instanceof zoho.ZohoError)) throw err;
  return res.status(502).json({ error: zoho.describe(err), code: err.code || 'zoho_error', zoho: zoho.status().state });
}

function sendFailure(res, err) {
  if (err instanceof sender.SendError) return res.status(err.status || 400).json({ error: err.message });
  return zohoFailure(res, err);
}

// Server-Sent Events: returns send(data); cleans up on close.
function openSse(req, res, onClose) {
  res.set({
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-store',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.flushHeaders();
  const ping = setInterval(() => res.write(': ping\n\n'), 25000);
  req.on('close', () => {
    clearInterval(ping);
    if (onClose) onClose();
  });
  return (data) => res.write(`data: ${JSON.stringify(data)}\n\n`);
}

// ---- Zoho Books (step 3) -----------------------------------------------------------
app.get('/auth/zoho', (req, res) => {
  const problems = zoho.configProblems();
  if (problems.length) return res.redirect('/settings?zoho=error&msg=' + encodeURIComponent(problems.join(' ')));
  const state = zoho.newState();
  req.session.zohoState = state;
  req.session.save(() => res.redirect(zoho.authUrl(state)));
});

app.get('/zoho/callback', async (req, res) => {
  const fail = (msg) => res.redirect('/settings?zoho=error&msg=' + encodeURIComponent(msg));
  const expected = req.session.zohoState;
  delete req.session.zohoState;
  if (req.query.error) {
    return fail(req.query.error === 'access_denied' ? 'Zoho access was not approved. Press Connect again and choose Accept.' : `Zoho returned an error: ${req.query.error}.`);
  }
  const state = String(req.query.state || '');
  if (!expected || state.length !== expected.length || !crypto.timingSafeEqual(Buffer.from(state), Buffer.from(expected))) {
    return fail('The sign-in link expired or was opened in a different browser. Press Connect again.');
  }
  const code = String(req.query.code || '');
  if (!code) return fail('Zoho did not return an authorization code. Press Connect again.');
  try {
    await zoho.connect(code, String(req.query['accounts-server'] || ''));
    invoices.forget();
    res.redirect('/settings?zoho=connected');
  } catch (err) {
    fail(zoho.describe(err));
  }
});

app.get('/api/zoho/status', (req, res) => res.json(zoho.status()));
app.post('/api/zoho/check', async (req, res) => res.json(await zoho.check()));
app.post('/api/zoho/disconnect', async (req, res) => {
  const s = await zoho.disconnect();
  invoices.forget();
  res.json(s);
});
app.get('/api/zoho/templates', async (req, res) => res.json(await invoices.templateDiagnostics()));

// ---- WhatsApp (step 4) -----------------------------------------------------------------
app.get('/api/whatsapp/status', (req, res) => res.json(whatsapp.status()));

app.get('/api/whatsapp/events', (req, res) => {
  const onChange = (s) => send(s);
  const send = openSse(req, res, () => whatsapp.events.off('change', onChange));
  send(whatsapp.status());
  whatsapp.events.on('change', onChange);
});

app.post('/api/whatsapp/link', async (req, res) => {
  try {
    res.json(await whatsapp.startLinking());
  } catch (err) {
    console.error('WhatsApp link failed:', err.message);
    res.status(500).json({ error: "Couldn't start WhatsApp linking. Try again in a moment." });
  }
});

app.post('/api/whatsapp/disconnect', async (req, res) => res.json(await whatsapp.logout()));

// ---- Invoices (step 5) -------------------------------------------------------------------
app.get('/api/invoices/unsent', async (req, res) => {
  try {
    const data = await invoices.getUnsent({ refresh: req.query.refresh === '1' });
    res.json({ syncedAt: data.syncedAt, currency: data.currency, invoices: data.invoices.map(invoices.publicInvoice) });
  } catch (err) {
    zohoFailure(res, err);
  }
});

app.get('/api/invoices/unsent-count', (req, res) => res.json({ count: invoices.cachedUnsentCount() }));

app.get('/api/invoices/:id/pdf', async (req, res) => {
  noStore(res);
  if (!isId(req.params.id)) return res.status(400).type('text/plain').send('Invalid invoice id.');
  try {
    const pdf = await invoices.fetchPdf(req.params.id);
    res.type('application/pdf');
    res.set('Content-Disposition', `inline; filename="invoice-${req.params.id}.pdf"`);
    res.send(pdf);
  } catch (err) {
    const status = err.status === 403 || err.code === 'not_connected' || err.code === 'expired' ? 403 : 500;
    res.status(status).type('text/plain').send(err instanceof zoho.ZohoError ? zoho.describe(err) : "Couldn't load the PDF.");
  }
});

// ---- Message template (step 6) -------------------------------------------------------------
app.get('/api/template', (req, res) =>
  res.json({ ...template.get(), variables: template.VARIABLES, defaultText: template.DEFAULT_TEXT, maxLength: template.MAX_LENGTH })
);

app.put('/api/template', (req, res) => {
  try {
    res.json(template.save(req.body && req.body.text));
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

app.get('/api/template/example', async (req, res) => {
  if (!zoho.isConnected()) return res.json({ example: null, reason: "Connect Zoho Books to preview with a real invoice." });
  try {
    const data = await zoho.request('GET', '/invoices', {
      params: { status: 'unpaid', sort_column: 'date', sort_order: 'D', per_page: 1 },
    });
    const inv = data && data.invoices && data.invoices[0];
    if (!inv) return res.json({ example: null, reason: 'There are no unpaid invoices in Zoho Books to preview with.' });
    let contact = null;
    try {
      contact = await invoices.getContact(inv.customer_id);
    } catch {
      contact = null;
    }
    res.json({ example: { invoiceNumber: inv.invoice_number, values: template.valuesFor(inv, contact) } });
  } catch (err) {
    res.json({ example: null, reason: zoho.describe(err) });
  }
});

// ---- Sending (step 7) ------------------------------------------------------------------------
app.get('/api/send/config', (req, res) => res.json({ ...sender.config(), activeJob: sender.activeJob() }));

app.post('/api/send/preview', async (req, res) => {
  const body = req.body || {};
  try {
    if (invoices.cachedUnsentCount() === null) await invoices.getUnsent().catch(() => {});
    res.json({ ...sender.preview(body.invoiceId, body.text), variables: template.VARIABLES, maxLength: template.MAX_LENGTH });
  } catch (err) {
    sendFailure(res, err);
  }
});

app.post('/api/send', async (req, res) => {
  const body = req.body || {};
  try {
    res.json(
      await sender.start({ invoiceIds: body.invoiceIds, resend: body.resend === true, text: body.text, pdfTemplateId: body.pdfTemplateId })
    );
  } catch (err) {
    sendFailure(res, err);
  }
});

app.get('/api/send/:id', (req, res) => {
  if (!isUuid(req.params.id)) return res.status(400).json({ error: 'Invalid job id.' });
  const snap = sender.snapshot(req.params.id);
  if (!snap) return res.status(404).json({ error: 'Send job not found.' });
  res.json(snap);
});

app.get('/api/send/:id/events', (req, res) => {
  if (!isUuid(req.params.id)) return res.status(400).json({ error: 'Invalid job id.' });
  const first = sender.snapshot(req.params.id);
  if (!first) return res.status(404).json({ error: 'Send job not found.' });
  let unsubscribe = () => {};
  const send = openSse(req, res, () => unsubscribe());
  send(first);
  unsubscribe = sender.subscribe(req.params.id, send);
});

app.post('/api/send/:id/stop', (req, res) => {
  if (!isUuid(req.params.id)) return res.status(400).json({ error: 'Invalid job id.' });
  const snap = sender.stop(req.params.id);
  if (!snap) return res.status(404).json({ error: 'Send job not found.' });
  res.json(snap);
});

// ---- Sent history (step 8) ------------------------------------------------------------------
function sinceFor(range) {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  if (range === 'today') return d.toISOString();
  if (range === '7d') {
    d.setDate(d.getDate() - 6);
    return d.toISOString();
  }
  if (range === 'month') {
    d.setDate(1);
    return d.toISOString();
  }
  return null;
}

function publicSend(r) {
  return {
    id: r.id,
    jobId: r.job_id,
    invoiceId: r.invoice_id,
    number: r.invoice_number,
    name: r.customer_name,
    phone: r.phone,
    amount: r.amount,
    currency: r.currency,
    dueDate: r.due_date,
    status: r.status,
    error: r.error,
    testMode: Boolean(r.test_mode),
    createdAt: r.created_at,
    sentAt: r.sent_at,
    deliveredAt: r.delivered_at,
  };
}

app.get('/api/sent', (req, res) => {
  const range = ['today', '7d', 'month', 'all'].includes(req.query.range) ? req.query.range : '7d';
  const status = ['all', 'delivered', 'failed'].includes(req.query.status) ? req.query.status : 'all';
  const search = String(req.query.search || '').trim().slice(0, 100);
  const orgId = zoho.currentOrgId();
  const result = history.listSends({ orgId, search, status, since: sinceFor(range) });
  res.json({
    range,
    status,
    search,
    total: result.total,
    counts: result.counts,
    rows: result.rows.map(publicSend),
    failedToResend: history.failedToResend(orgId).map(publicSend),
    org: orgId ? { id: orgId, name: (zoho.status().orgName || null) } : null,
  });
});

// ---- Dashboard (step 9) ---------------------------------------------------------------------------
app.get('/api/dashboard', async (req, res) => {
  const wa = whatsapp.status();
  const orgId = zoho.currentOrgId(); // history is shown only for the connected Zoho organization
  const out = {
    zoho: zoho.status(),
    whatsapp: { status: wa.status, name: wa.name, number: wa.number, connectedSince: wa.connectedSince, linkedAt: wa.linkedAt },
    send: sender.config(),
    stats: history.dashboardStats(orgId),
    jobs: history.recentJobs(5, orgId).map((j) => ({
      id: j.id,
      total: j.total,
      ok: j.ok,
      failed: j.failed,
      testMode: Boolean(j.test_mode),
      stopped: Boolean(j.stopped),
      createdAt: j.created_at,
      finishedAt: j.finished_at,
    })),
    failures: history.recentFailures(3, orgId).map((f) => ({
      invoiceId: f.invoice_id,
      number: f.invoice_number,
      name: f.customer_name,
      error: f.error,
      at: f.updated_at || f.created_at,
      testMode: Boolean(f.test_mode),
    })),
    activity: history.recentActivity(6, orgId).map((a) => ({
      invoiceId: a.invoice_id,
      number: a.invoice_number,
      name: a.customer_name,
      status: a.status,
      error: a.error,
      testMode: Boolean(a.test_mode),
      at: a.updated_at,
    })),
    unsent: null,
    unsentError: null,
  };
  out.send.testPhone = out.send.testPhone ? true : false;
  if (out.zoho.state === 'connected') {
    try {
      const u = await invoices.getUnsent({ refresh: req.query.refresh === '1' });
      const list = u.invoices;
      const inWeek = new Date();
      inWeek.setDate(inWeek.getDate() + 7);
      const weekKey = `${inWeek.getFullYear()}-${String(inWeek.getMonth() + 1).padStart(2, '0')}-${String(inWeek.getDate()).padStart(2, '0')}`;
      out.unsent = {
        dueSoon: list.filter((i) => !i.overdue && i.dueDate && i.dueDate <= weekKey).length,
        top: list
          .filter((i) => i.phone && !i.phoneProblem)
          .slice(0, 5)
          .map(invoices.publicInvoice),
        syncedAt: u.syncedAt,
        currency: u.currency,
        count: list.length,
        total: list.reduce((s, i) => s + i.amount, 0),
        overdue: list.filter((i) => i.overdue).length,
        missingPhone: list.filter((i) => !i.phone || i.phoneProblem).length,
        ready: list.filter((i) => i.phone && !i.phoneProblem).length,
      };
    } catch (err) {
      out.unsentError = err instanceof zoho.ZohoError ? zoho.describe(err) : "Couldn't load invoices.";
    }
  }
  res.json(out);
});

// ---- Unknown API routes ----------------------------------------------------------------------
app.use('/api', (req, res) => res.status(404).json({ error: 'not_found' }));

// ---- Errors ---------------------------------------------------------------
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  console.error('Request error:', err.message);
  const status = err.status || err.statusCode || 500;
  if (req.path.startsWith('/api/') || req.is('json')) {
    return res.status(status).json({ error: status === 400 ? 'bad_request' : 'server_error' });
  }
  res.status(status).send('Something went wrong.');
});

process.on('unhandledRejection', (reason) => {
  console.error('Unhandled promise rejection:', reason instanceof Error ? reason.message : reason);
});

// ---- Startup ------------------------------------------------------------------------------------
const interrupted = history.failInterrupted();
if (interrupted) console.warn(`Marked ${interrupted} unfinished send(s) as failed after a restart.`);

for (const p of zoho.configProblems()) console.warn(`WARNING: Zoho Books: ${p}`);
const sendCfg = sender.config();
if (sendCfg.testMode) {
  console.log('Send mode: TEST (every message goes to TEST_PHONE).');
  if (!sendCfg.testPhone) console.warn('WARNING: TEST_PHONE is missing or invalid; sending is blocked until it is set.');
} else {
  console.log('Send mode: LIVE (messages go to customers).');
}
zoho.startHealthCheck();

const PORT = process.env.PORT || 3000;
app.listen(PORT, (err) => {
  if (err) {
    console.error(`ERROR: can't listen on port ${PORT}: ${err.message}. Is the portal already running?`);
    process.exit(1);
  }
  console.log(`Portal listening on port ${PORT}`);
  whatsapp.init().catch((err) => console.error('WhatsApp start failed:', err.message));
});
