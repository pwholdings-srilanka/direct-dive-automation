// history.js: send history in SQLite (send_jobs + sends tables) and the queries for
// the Unsent page ("already sent" set), the sender, the Sent page and the dashboard.
// "Sent" means at least one row with status sent/delivered/read AND test_mode = 0.
// Every row belongs to one Zoho Books organization (org_id); all queries only see the connected one.

const { db } = require('./db');

db.exec(`
  CREATE TABLE IF NOT EXISTS send_jobs (
    id          TEXT PRIMARY KEY,
    created_at  TEXT NOT NULL,
    finished_at TEXT,
    total       INTEGER NOT NULL DEFAULT 0,
    stopped     INTEGER NOT NULL DEFAULT 0,
    test_mode   INTEGER NOT NULL DEFAULT 1
  );
  CREATE TABLE IF NOT EXISTS sends (
    id             INTEGER PRIMARY KEY AUTOINCREMENT,
    job_id         TEXT NOT NULL,
    invoice_id     TEXT NOT NULL,
    invoice_number TEXT,
    customer_id    TEXT,
    customer_name  TEXT,
    phone          TEXT,
    amount         REAL,
    currency       TEXT,
    due_date       TEXT,
    message        TEXT,
    status         TEXT NOT NULL DEFAULT 'queued',
    error          TEXT,
    wa_message_id  TEXT,
    test_mode      INTEGER NOT NULL DEFAULT 1,
    created_at     TEXT NOT NULL,
    sent_at        TEXT,
    delivered_at   TEXT,
    updated_at     TEXT
  );
  CREATE INDEX IF NOT EXISTS idx_sends_invoice ON sends (invoice_id);
  CREATE INDEX IF NOT EXISTS idx_sends_status ON sends (status);
  CREATE INDEX IF NOT EXISTS idx_sends_created ON sends (created_at);
  CREATE INDEX IF NOT EXISTS idx_sends_wa ON sends (wa_message_id);
  CREATE INDEX IF NOT EXISTS idx_sends_job ON sends (job_id);
`);

// Each send belongs to one Zoho Books organization. Rows written before this column existed stay NULL
// (their organization is unknown), so they are kept but never shown for any organization.
for (const table of ["sends", "send_jobs"]) {
  const cols = db.prepare(`PRAGMA table_info(${table})`).all().map((c) => c.name);
  if (!cols.includes("org_id")) db.exec(`ALTER TABLE ${table} ADD COLUMN org_id TEXT`);
}
db.exec("CREATE INDEX IF NOT EXISTS idx_sends_org ON sends (org_id)");

const now = () => new Date().toISOString();
const SUCCESS = "('sent','delivered','read')";

// ---- Unsent page ------------------------------------------------------------
function sentInvoiceIds(orgId) {
  if (!orgId) return new Set();
  const rows = db.prepare(`SELECT DISTINCT invoice_id FROM sends WHERE org_id = ? AND status IN ${SUCCESS} AND test_mode = 0`).all(String(orgId));
  return new Set(rows.map((r) => r.invoice_id));
}

// ---- Jobs and rows (sender) ---------------------------------------------------
function createJob(id, total, testMode, orgId) {
  db.prepare('INSERT INTO send_jobs (id, created_at, total, test_mode, org_id) VALUES (?, ?, ?, ?, ?)').run(id, now(), total, testMode ? 1 : 0, orgId ? String(orgId) : null);
}

function finishJob(id, stopped) {
  db.prepare('UPDATE send_jobs SET finished_at = ?, stopped = ? WHERE id = ?').run(now(), stopped ? 1 : 0, id);
}

function getJob(id) {
  const job = db.prepare('SELECT * FROM send_jobs WHERE id = ?').get(id);
  if (!job) return null;
  job.sends = db.prepare('SELECT * FROM sends WHERE job_id = ? ORDER BY id').all(id);
  return job;
}

function addSend(row) {
  const t = now();
  const info = db
    .prepare(
      `INSERT INTO sends (job_id, invoice_id, invoice_number, customer_id, customer_name, phone, amount, currency,
        due_date, message, status, test_mode, org_id, created_at, updated_at)
       VALUES (@job_id, @invoice_id, @invoice_number, @customer_id, @customer_name, @phone, @amount, @currency,
        @due_date, @message, 'queued', @test_mode, @org_id, @t, @t)`
    )
    .run({ message: null, ...row, test_mode: row.test_mode ? 1 : 0, org_id: row.org_id ? String(row.org_id) : null, t });
  return info.lastInsertRowid;
}

// Status change for one row. extra: {error, waMessageId, message, amount}
function setStatus(id, status, extra = {}) {
  const t = now();
  const sets = ['status = @status', 'updated_at = @t'];
  const params = { id, status, t };
  if ('error' in extra) {
    sets.push('error = @error');
    params.error = extra.error == null ? null : String(extra.error).slice(0, 300);
  }
  if (extra.waMessageId) {
    sets.push('wa_message_id = @wa');
    params.wa = extra.waMessageId;
  }
  if (extra.message != null) {
    sets.push('message = @message');
    params.message = extra.message;
  }
  if (extra.amount != null) {
    sets.push('amount = @amount');
    params.amount = extra.amount;
  }
  if (status === 'sent') sets.push('sent_at = @t');
  if (status === 'delivered' || status === 'read') sets.push('delivered_at = COALESCE(delivered_at, @t)');
  db.prepare(`UPDATE sends SET ${sets.join(', ')} WHERE id = @id`).run(params);
}

// Receipts only move forward: sent -> delivered -> read. Returns the updated rows.
function applyReceipt(waMessageId, kind) {
  if (!waMessageId || (kind !== 'delivered' && kind !== 'read')) return [];
  const allowedFrom = kind === 'delivered' ? ['sent'] : ['sent', 'delivered'];
  const rows = db
    .prepare(`SELECT id, job_id, status FROM sends WHERE wa_message_id = ? AND status IN (${allowedFrom.map(() => '?').join(',')})`)
    .all(waMessageId, ...allowedFrom);
  for (const r of rows) setStatus(r.id, kind);
  return rows.map((r) => ({ id: r.id, jobId: r.job_id, status: kind }));
}

// After Stop: delete rows that were never attempted.
function removeQueued(jobId) {
  return db.prepare("DELETE FROM sends WHERE job_id = ? AND status = 'queued'").run(jobId).changes;
}

// On startup: nothing can be in flight, so mark leftovers failed and close their jobs.
function failInterrupted() {
  const t = now();
  const res = db
    .prepare("UPDATE sends SET status = 'failed', error = 'Interrupted by a server restart', updated_at = ? WHERE status IN ('queued','sending')")
    .run(t);
  db.prepare('UPDATE send_jobs SET finished_at = ?, stopped = 1 WHERE finished_at IS NULL').run(t);
  return res.changes;
}

// ---- Sent page -------------------------------------------------------------------
function listSends({ orgId = null, search = '', status = 'all', since = null, limit = 200, offset = 0 } = {}) {
  if (!orgId) return { rows: [], total: 0, counts: { all: 0, delivered: 0, failed: 0 } };
  const where = ["org_id = @org", "status <> 'queued'"];
  const params = { org: String(orgId) };
  if (since) {
    where.push('created_at >= @since');
    params.since = since;
  }
  if (search) {
    where.push('(LOWER(customer_name) LIKE @q OR LOWER(invoice_number) LIKE @q OR phone LIKE @q)');
    params.q = `%${search.toLowerCase().replace(/[%_]/g, '')}%`;
  }
  const base = where.join(' AND ');

  const counts = db
    .prepare(
      `SELECT COUNT(*) AS all_count,
              SUM(CASE WHEN status IN ('delivered','read') THEN 1 ELSE 0 END) AS delivered,
              SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) AS failed
       FROM sends WHERE ${base}`
    )
    .get(params);

  let filter = base;
  if (status === 'delivered') filter += " AND status IN ('delivered','read')";
  else if (status === 'failed') filter += " AND status = 'failed'";

  const total = db.prepare(`SELECT COUNT(*) AS n FROM sends WHERE ${filter}`).get(params).n;
  const rows = db
    .prepare(`SELECT * FROM sends WHERE ${filter} ORDER BY created_at DESC, id DESC LIMIT @limit OFFSET @offset`)
    .all({ ...params, limit, offset });

  return {
    rows,
    total,
    counts: { all: counts.all_count || 0, delivered: counts.delivered || 0, failed: counts.failed || 0 },
  };
}

// Invoices whose latest attempt failed and that were never sent successfully (live).
function failedToResend(orgId) {
  if (!orgId) return [];
  return db
    .prepare(
      `SELECT s.* FROM sends s
       WHERE s.org_id = @org
         AND s.id = (SELECT MAX(id) FROM sends WHERE org_id = @org AND invoice_id = s.invoice_id AND status <> 'queued')
         AND s.status = 'failed'
         AND NOT EXISTS (SELECT 1 FROM sends x WHERE x.org_id = @org AND x.invoice_id = s.invoice_id AND x.status IN ${SUCCESS} AND x.test_mode = 0)
       ORDER BY s.id DESC`
    )
    .all({ org: String(orgId) });
}

// ---- Dashboard ---------------------------------------------------------------------
function localDay(iso) {
  const d = new Date(iso);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function dashboardStats(orgId) {
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  start.setDate(start.getDate() - 6);
  const rows = orgId
    ? db
        .prepare("SELECT status, created_at FROM sends WHERE org_id = ? AND test_mode = 0 AND status <> 'queued' AND created_at >= ?")
        .all(String(orgId), start.toISOString())
    : [];

  const week = [];
  for (let i = 0; i < 7; i++) {
    const d = new Date(start);
    d.setDate(start.getDate() + i);
    week.push({ day: localDay(d.toISOString()), sent: 0, failed: 0 });
  }
  const byDay = Object.fromEntries(week.map((w) => [w.day, w]));
  const todayKey = localDay(new Date().toISOString());
  const today = { sent: 0, delivered: 0, read: 0, failed: 0 };

  for (const r of rows) {
    const key = localDay(r.created_at);
    const ok = r.status === 'sent' || r.status === 'delivered' || r.status === 'read';
    if (byDay[key]) {
      if (ok) byDay[key].sent++;
      else if (r.status === 'failed') byDay[key].failed++;
    }
    if (key === todayKey) {
      if (ok) today.sent++;
      if (r.status === 'delivered' || r.status === 'read') today.delivered++;
      if (r.status === 'read') today.read++;
      if (r.status === 'failed') today.failed++;
    }
  }
  return { today, week };
}

function recentJobs(limit = 5, orgId) {
  if (!orgId) return [];
  return db
    .prepare(
      `SELECT j.*,
              (SELECT COUNT(*) FROM sends s WHERE s.job_id = j.id AND s.status IN ${SUCCESS}) AS ok,
              (SELECT COUNT(*) FROM sends s WHERE s.job_id = j.id AND s.status = 'failed') AS failed
       FROM send_jobs j WHERE j.org_id = ? ORDER BY j.created_at DESC LIMIT ?`
    )
    .all(String(orgId), limit);
}

function recentFailures(limit = 3, orgId) {
  if (!orgId) return [];
  return db
    .prepare(
      "SELECT invoice_id, invoice_number, customer_name, error, created_at, updated_at, test_mode FROM sends WHERE org_id = ? AND status = 'failed' ORDER BY id DESC LIMIT ?"
    )
    .all(String(orgId), limit);
}

// Latest status changes (sent / delivered / read / failed), newest first.
function recentActivity(limit = 6, orgId) {
  if (!orgId) return [];
  return db
    .prepare(
      "SELECT invoice_id, invoice_number, customer_name, status, error, test_mode, updated_at FROM sends WHERE org_id = ? AND status IN ('sent','delivered','read','failed') ORDER BY updated_at DESC, id DESC LIMIT ?"
    )
    .all(String(orgId), limit);
}

module.exports = {
  recentActivity,
  sentInvoiceIds,
  createJob, finishJob, getJob, addSend, setStatus, applyReceipt, removeQueued, failInterrupted,
  listSends, failedToResend,
  dashboardStats, recentJobs, recentFailures,
};
