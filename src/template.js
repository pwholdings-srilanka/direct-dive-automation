// template.js: the WhatsApp message template sent as the PDF caption.
// Stored in kv.message_template as {text, updatedAt}. Placeholders look like {first_name}.

const { getJSON, setJSON } = require('./db');

const KV_KEY = 'message_template';
const MAX_LENGTH = 1000;

const DEFAULT_TEXT = [
  'Dear {first_name},',
  '',
  'Please find attached invoice {invoice_no} for {amount}, due {due_date}.',
  '',
  'Thank you,',
  'Direct Drive Automotive',
].join('\n');

const VARIABLES = {
  first_name: "Customer's first name",
  resident_name: "Customer's full name",
  invoice_no: 'Invoice number',
  invoice_date: 'Invoice date',
  amount: 'Balance due, with currency',
  due_date: 'Due date',
};

function get() {
  const saved = getJSON(KV_KEY);
  if (saved && typeof saved.text === 'string' && saved.text.trim()) {
    return { text: saved.text, updatedAt: saved.updatedAt || null, isDefault: false };
  }
  return { text: DEFAULT_TEXT, updatedAt: null, isDefault: true };
}

// Error string, or null when valid.
function validate(text) {
  if (typeof text !== 'string' || !text.trim()) return 'The message cannot be empty.';
  if (text.length > MAX_LENGTH) return `The message is too long (${text.length} / ${MAX_LENGTH} characters).`;
  const unknown = [];
  for (const m of text.matchAll(/\{(\w+)\}/g)) {
    if (!Object.prototype.hasOwnProperty.call(VARIABLES, m[1]) && !unknown.includes(m[1])) unknown.push(m[1]);
  }
  if (unknown.length === 1) return `Unknown field: {${unknown[0]}}.`;
  if (unknown.length > 1) return `Unknown fields: ${unknown.map((u) => `{${u}}`).join(', ')}.`;
  return null;
}

function save(text) {
  const err = validate(text);
  if (err) {
    const e = new Error(err);
    e.status = 400;
    throw e;
  }
  setJSON(KV_KEY, { text: text.replace(/\r\n?/g, '\n'), updatedAt: new Date().toISOString() });
  return get();
}

function fmtDate(value) {
  if (!value) return '';
  const d = /^\d{4}-\d{2}-\d{2}$/.test(value) ? new Date(value + 'T00:00:00') : new Date(value);
  if (isNaN(d)) return String(value);
  return d.toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' });
}

function fmtMoney(amount, currency) {
  const n = (Number(amount) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return currency ? `${currency} ${n}` : n;
}

// invoice: a Zoho invoice object (or our cached raw fields); contact: optional Zoho contact.
function valuesFor(invoice, contact) {
  const name = String(invoice.customer_name || '').trim();
  const first = (contact && String(contact.first_name || '').trim()) || name.split(/\s+/)[0] || '';
  return {
    first_name: first,
    resident_name: name,
    invoice_no: invoice.invoice_number || '',
    invoice_date: fmtDate(invoice.date),
    amount: fmtMoney(invoice.balance, invoice.currency_code),
    due_date: fmtDate(invoice.due_date),
  };
}

// Replace known {keys}; leave unknown ones untouched.
function render(text, values) {
  return String(text).replace(/\{(\w+)\}/g, (whole, key) =>
    Object.prototype.hasOwnProperty.call(values, key) ? String(values[key]) : whole
  );
}

module.exports = { MAX_LENGTH, DEFAULT_TEXT, VARIABLES, get, validate, save, valuesFor, render };
