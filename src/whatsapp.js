// whatsapp.js: WhatsApp link via Baileys (WhatsApp Web protocol).
// QR linking (pushed as SVG through `events`), credentials in auth_info/, auto-reconnect with back-off,
// delivery receipts, and helpers for the sender (getSocket / waitForConnection).
// Baileys is an ES module, so it is loaded with import() and cached.

const fs = require('fs');
const path = require('path');
const { EventEmitter } = require('events');
const QRCode = require('qrcode');
const pino = require('pino');
const { getJSON, setJSON, remove } = require('./db');

const AUTH_DIR = process.env.WHATSAPP_AUTH_DIR || path.join(__dirname, '..', 'auth_info');
const KV_KEY = 'whatsapp';
const BACKOFF_S = [2, 5, 10, 30, 60];
const FIRST_QR_MS = 60000;
const NEXT_QR_MS = 20000;
const LOGGED_OUT_MSG = "This portal was removed from the phone's Linked devices. Scan a new QR code to link again.";

const logger = pino({ level: process.env.WHATSAPP_LOG_LEVEL || 'warn' });
const events = new EventEmitter();
events.setMaxListeners(100);

let baileys = null;
async function lib() {
  if (!baileys) baileys = await import('@whiskeysockets/baileys');
  return baileys;
}

let sock = null;
let generation = 0; // ignore events from old sockets
let phase = 'idle'; // idle | starting | qr | qr_expired | connecting | connected | logged_out
let qrSvg = null;
let qrExpiresAt = null;
let qrCount = 0;
let qrTimer = null;
let lastError = null;
let retries = 0;
let reconnectTimer = null;
let manualStop = false;

function credsFile() {
  return path.join(AUTH_DIR, 'creds.json');
}

// Linked = credentials exist with a registered account.
function isLinked() {
  try {
    const creds = JSON.parse(fs.readFileSync(credsFile(), 'utf8'));
    return Boolean(creds && creds.me && creds.me.id);
  } catch {
    return false;
  }
}

function clearAuth() {
  try {
    fs.rmSync(AUTH_DIR, { recursive: true, force: true });
  } catch (err) {
    logger.warn({ err: err.message }, 'could not clear auth_info');
  }
}

function status() {
  const profile = getJSON(KV_KEY) || {};
  const s = phase === 'connected' ? 'connected' : phase === 'starting' || phase === 'connecting' ? 'connecting' : 'disconnected';
  const out = {
    status: s,
    phase,
    linked: phase === 'connected' || isLinked(),
    name: profile.name || null,
    number: profile.number || null,
    linkedAt: profile.linkedAt || null,
    connectedSince: phase === 'connected' ? profile.connectedSince || null : null,
    qrSvg: null,
    qrExpiresAt: null,
    lastError,
  };
  if (phase === 'qr') {
    out.qrSvg = qrSvg;
    out.qrExpiresAt = qrExpiresAt;
  }
  return out;
}

function setPhase(next, err) {
  phase = next;
  if (err !== undefined) lastError = err;
  if (next !== 'qr') {
    qrSvg = null;
    qrExpiresAt = null;
    clearTimeout(qrTimer);
  }
  events.emit('change', status());
}

function clearReconnect() {
  clearTimeout(reconnectTimer);
  reconnectTimer = null;
}

function scheduleReconnect() {
  clearReconnect();
  const delay = BACKOFF_S[Math.min(retries, BACKOFF_S.length - 1)] * 1000;
  retries++;
  setPhase('connecting');
  reconnectTimer = setTimeout(() => {
    connect().catch((err) => {
      logger.error({ err: err.message }, 'reconnect failed');
      scheduleReconnect();
    });
  }, delay);
  reconnectTimer.unref();
}

function closeSocket() {
  generation++;
  if (sock) {
    try {
      sock.ev.removeAllListeners();
    } catch {
      /* ignore */
    }
    try {
      sock.end(undefined);
    } catch {
      /* ignore */
    }
  }
  sock = null;
}

function numberFromJid(jid) {
  const m = String(jid || '').match(/^(\d+)/);
  return m ? m[1] : null;
}

async function connect() {
  clearReconnect();
  closeSocket();
  const gen = generation;
  if (phase !== 'connecting') setPhase(isLinked() ? 'connecting' : 'starting');

  const { default: makeWASocket, useMultiFileAuthState, fetchLatestBaileysVersion, makeCacheableSignalKeyStore, DisconnectReason } =
    await lib();
  fs.mkdirSync(AUTH_DIR, { recursive: true });
  const { state, saveCreds } = await useMultiFileAuthState(AUTH_DIR);

  let version;
  try {
    ({ version } = await fetchLatestBaileysVersion());
  } catch {
    version = undefined; // fall back to the version bundled with Baileys
  }
  if (gen !== generation) return; // superseded while awaiting

  const options = {
    auth: { creds: state.creds, keys: makeCacheableSignalKeyStore(state.keys, logger) },
    browser: ['Windows', 'Chrome', '10.0'],
    logger,
    markOnlineOnConnect: false,
    syncFullHistory: false,
  };
  if (version) options.version = version;
  sock = makeWASocket(options);
  qrCount = 0;

  sock.ev.on('creds.update', saveCreds);

  sock.ev.on('connection.update', async (update) => {
    if (gen !== generation) return;
    const { connection, lastDisconnect, qr } = update;

    if (qr) {
      qrCount++;
      const ttl = qrCount === 1 ? FIRST_QR_MS : NEXT_QR_MS;
      try {
        qrSvg = await QRCode.toString(qr, {
          type: 'svg',
          margin: 0,
          errorCorrectionLevel: 'M',
          color: { dark: '#03090d', light: '#ffffff' },
        });
      } catch (err) {
        logger.error({ err: err.message }, 'QR render failed');
      }
      if (gen !== generation) return;
      qrExpiresAt = new Date(Date.now() + ttl).toISOString();
      phase = 'qr';
      lastError = null;
      clearTimeout(qrTimer);
      // Fallback: if Baileys stops issuing codes, show "Get a new code".
      qrTimer = setTimeout(() => {
        if (gen === generation && phase === 'qr' && Date.now() >= Date.parse(qrExpiresAt)) {
          closeSocket();
          setPhase('qr_expired');
        }
      }, ttl + 5000);
      qrTimer.unref();
      events.emit('change', status());
    }

    if (connection === 'open') {
      retries = 0;
      const prev = getJSON(KV_KEY) || {};
      const now = new Date().toISOString();
      const user = sock.user || {};
      setJSON(KV_KEY, {
        name: user.name || user.verifiedName || user.notify || prev.name || null,
        number: numberFromJid(user.id) || prev.number || null,
        linkedAt: prev.linkedAt || now,
        connectedSince: now,
      });
      setPhase('connected', null);
      return;
    }

    if (connection === 'close') {
      if (manualStop) return;
      const code = lastDisconnect && lastDisconnect.error && lastDisconnect.error.output && lastDisconnect.error.output.statusCode;
      const linked = isLinked();

      if (code === DisconnectReason.loggedOut) {
        closeSocket();
        clearAuth();
        remove(KV_KEY);
        setPhase('logged_out', LOGGED_OUT_MSG);
        return;
      }
      if (code === DisconnectReason.restartRequired) {
        // Normal right after scanning the QR code.
        connect().catch((err) => {
          logger.error({ err: err.message }, 'restart after scan failed');
          scheduleReconnect();
        });
        return;
      }
      if (code === DisconnectReason.connectionReplaced) {
        logger.warn('WhatsApp connection replaced by another session; not retrying.');
        closeSocket();
        setPhase('idle', 'Another WhatsApp Web session took over this link. Press Reconnect to use it here again.');
        return;
      }
      if (linked) {
        scheduleReconnect();
        return;
      }
      // Not linked yet: the QR codes ran out.
      closeSocket();
      setPhase('qr_expired');
    }
  });

  // Delivery receipts for our own messages: 3 = delivered, 4+ = read/played.
  sock.ev.on('messages.update', (updates) => {
    if (gen !== generation) return;
    for (const { key, update } of updates || []) {
      if (!key || !key.fromMe || !update || typeof update.status !== 'number') continue;
      if (update.status === 3) events.emit('receipt', { waMessageId: key.id, status: 'delivered' });
      else if (update.status >= 4) events.emit('receipt', { waMessageId: key.id, status: 'read' });
    }
  });
}

// On server start: reconnect only if a link already exists.
async function init() {
  if (isLinked()) await connect();
}

// Start (or restart) linking. No-op if connected or already in progress.
async function startLinking() {
  if (['connected', 'starting', 'qr'].includes(phase) && sock) return status();
  if (phase === 'connecting' && sock && !reconnectTimer) return status();
  manualStop = false;
  retries = 0;
  await connect();
  return status();
}

async function logout() {
  manualStop = true;
  clearReconnect();
  if (sock) {
    try {
      await Promise.race([sock.logout(), new Promise((r) => setTimeout(r, 5000))]);
    } catch {
      /* best effort */
    }
  }
  closeSocket();
  clearAuth();
  remove(KV_KEY);
  retries = 0;
  setPhase('idle', null);
  manualStop = false;
  return status();
}

function getSocket() {
  return phase === 'connected' ? sock : null;
}

// Resolves the socket once connected, or null after `ms`.
function waitForConnection(ms) {
  if (phase === 'connected') return Promise.resolve(sock);
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      events.off('change', onChange);
      resolve(null);
    }, ms);
    function onChange(s) {
      if (s.status === 'connected') {
        clearTimeout(timer);
        events.off('change', onChange);
        resolve(sock);
      }
    }
    events.on('change', onChange);
  });
}

module.exports = { events, init, startLinking, logout, status, getSocket, waitForConnection, isLinked };
