// db.js: opens the SQLite database (data/portal.db) and provides a small key/value store
// (kv table) for settings such as Zoho tokens, WhatsApp profile and the message template.

const fs = require('fs');
const path = require('path');
const Database = require('better-sqlite3');

const dataDir = process.env.PORTAL_DATA_DIR || path.join(__dirname, '..', 'data');
fs.mkdirSync(dataDir, { recursive: true });

const db = new Database(path.join(dataDir, 'portal.db'));
db.pragma('journal_mode = WAL');

db.exec(`
  CREATE TABLE IF NOT EXISTS kv (
    key        TEXT PRIMARY KEY,
    value      TEXT NOT NULL,
    updated_at TEXT
  )
`);

const selectStmt = db.prepare('SELECT value FROM kv WHERE key = ?');
const upsertStmt = db.prepare(`
  INSERT INTO kv (key, value, updated_at) VALUES (?, ?, ?)
  ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
`);
const deleteStmt = db.prepare('DELETE FROM kv WHERE key = ?');

// Returns the parsed JSON value for a key, or null if missing/unreadable.
function getJSON(key) {
  const row = selectStmt.get(key);
  if (!row) return null;
  try {
    return JSON.parse(row.value);
  } catch {
    return null;
  }
}

function setJSON(key, value) {
  upsertStmt.run(key, JSON.stringify(value), new Date().toISOString());
}

function remove(key) {
  deleteStmt.run(key);
}

module.exports = { db, getJSON, setJSON, remove };
