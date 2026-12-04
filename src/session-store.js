// session-store.js: an express-session Store that keeps sessions in SQLite,
// so staff stay logged in across server restarts. Expired rows are pruned hourly.

const session = require('express-session');
const { db } = require('./db');

db.exec(`
  CREATE TABLE IF NOT EXISTS sessions (
    sid     TEXT PRIMARY KEY,
    data    TEXT NOT NULL,
    expires INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS idx_sessions_expires ON sessions (expires);
`);

const DEFAULT_TTL_MS = 8 * 60 * 60 * 1000;
const PRUNE_EVERY_MS = 60 * 60 * 1000;

const getStmt = db.prepare('SELECT data, expires FROM sessions WHERE sid = ?');
const setStmt = db.prepare(`
  INSERT INTO sessions (sid, data, expires) VALUES (?, ?, ?)
  ON CONFLICT(sid) DO UPDATE SET data = excluded.data, expires = excluded.expires
`);
const touchStmt = db.prepare('UPDATE sessions SET expires = ? WHERE sid = ?');
const destroyStmt = db.prepare('DELETE FROM sessions WHERE sid = ?');
const pruneStmt = db.prepare('DELETE FROM sessions WHERE expires <= ?');

function expiryOf(sess) {
  const cookieExpires = sess && sess.cookie && sess.cookie.expires;
  if (cookieExpires) return new Date(cookieExpires).getTime();
  return Date.now() + DEFAULT_TTL_MS;
}

class SQLiteStore extends session.Store {
  constructor() {
    super();
    this.prune();
    this.timer = setInterval(() => this.prune(), PRUNE_EVERY_MS);
    this.timer.unref();
  }

  prune() {
    try {
      pruneStmt.run(Date.now());
    } catch (err) {
      console.error('Session prune failed:', err.message);
    }
  }

  get(sid, cb) {
    try {
      const row = getStmt.get(sid);
      if (!row || row.expires <= Date.now()) return cb(null, null);
      cb(null, JSON.parse(row.data));
    } catch (err) {
      cb(err);
    }
  }

  set(sid, sess, cb = () => {}) {
    try {
      setStmt.run(sid, JSON.stringify(sess), expiryOf(sess));
      cb(null);
    } catch (err) {
      cb(err);
    }
  }

  touch(sid, sess, cb = () => {}) {
    try {
      touchStmt.run(expiryOf(sess), sid);
      cb(null);
    } catch (err) {
      cb(err);
    }
  }

  destroy(sid, cb = () => {}) {
    try {
      destroyStmt.run(sid);
      cb(null);
    } catch (err) {
      cb(err);
    }
  }
}

module.exports = SQLiteStore;
