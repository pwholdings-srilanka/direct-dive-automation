require('dotenv').config();
// server.js: Express app for the WhatsApp Invoice Portal.
// Validates config, sets up sessions, the passcode login gate and the routes.

const path = require('path');
const crypto = require('crypto');
const express = require('express');
const session = require('express-session');
const SQLiteStore = require('./session-store');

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
// Temporary home page; step 2 replaces it with the dashboard shell.
app.get('/', (req, res) => {
  noStore(res);
  res.sendFile(path.join(PUBLIC_DIR, 'index.html'));
});

// ---- API ------------------------------------------------------------------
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

const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`Portal listening on port ${PORT}`);
});
