// zoho.js: Zoho Books connection. OAuth connect/disconnect, token storage in kv.zoho,
// automatic access-token refresh, request() helper for the Books API v3, and a periodic health check.
// Tokens never leave this module (status() has no tokens).

const crypto = require('crypto');
const axios = require('axios');
const { getJSON, setJSON, remove } = require('./db');

const REGIONS = {
  com: { accounts: 'https://accounts.zoho.com', api: 'https://www.zohoapis.com' },
  eu: { accounts: 'https://accounts.zoho.eu', api: 'https://www.zohoapis.eu' },
  in: { accounts: 'https://accounts.zoho.in', api: 'https://www.zohoapis.in' },
  'com.au': { accounts: 'https://accounts.zoho.com.au', api: 'https://www.zohoapis.com.au' },
  jp: { accounts: 'https://accounts.zoho.jp', api: 'https://www.zohoapis.jp' },
  ca: { accounts: 'https://accounts.zohocloud.ca', api: 'https://www.zohoapis.ca' },
  sa: { accounts: 'https://accounts.zoho.sa', api: 'https://www.zohoapis.sa' },
  'com.cn': { accounts: 'https://accounts.zoho.com.cn', api: 'https://www.zohoapis.com.cn' },
};

const SCOPES = [
  'ZohoBooks.invoices.READ',
  'ZohoBooks.invoices.UPDATE',
  'ZohoBooks.contacts.READ',
  'ZohoBooks.settings.READ',
].join(',');

const KV_KEY = 'zoho';
const TIMEOUT_MS = 30000;
const REFRESH_EARLY_MS = 2 * 60 * 1000;
const HEALTH_EVERY_MS = 30 * 60 * 1000;
const ACCOUNTS_RE = /^https:\/\/accounts\.(zoho|zohocloud)\.[a-z.]{2,10}$/;
const REJECTED_REFRESH = ['invalid_code', 'invalid_token', 'invalid_client', 'access_denied', 'invalid_grant'];

class ZohoError extends Error {
  constructor(message, { code = 'zoho_error', status = 502 } = {}) {
    super(message);
    this.name = 'ZohoError';
    this.code = code;
    this.status = status;
  }
}

function config() {
  const region = (process.env.ZOHO_REGION || 'com').trim();
  return {
    region,
    servers: REGIONS[region] || null,
    clientId: (process.env.ZOHO_CLIENT_ID || '').trim(),
    clientSecret: (process.env.ZOHO_CLIENT_SECRET || '').trim(),
    redirectUri: (process.env.ZOHO_REDIRECT_URI || '').trim(),
    orgId: (process.env.ZOHO_ORG_ID || '').trim(),
  };
}

// Human-readable list of missing/invalid settings. Empty array = OK.
function configProblems() {
  const c = config();
  const problems = [];
  if (!c.servers) problems.push(`ZOHO_REGION "${c.region}" is not valid. Use one of: ${Object.keys(REGIONS).join(', ')}.`);
  if (!c.clientId) problems.push('ZOHO_CLIENT_ID is missing.');
  if (!c.clientSecret) problems.push('ZOHO_CLIENT_SECRET is missing.');
  if (!c.redirectUri) problems.push('ZOHO_REDIRECT_URI is missing.');
  else if (!/^https?:\/\/[^/]+\/zoho\/callback$/.test(c.redirectUri))
    problems.push('ZOHO_REDIRECT_URI must end with /zoho/callback (for example https://your-domain/zoho/callback).');
  if (!c.orgId) problems.push('ZOHO_ORG_ID is missing.');
  else if (!/^\d+$/.test(c.orgId)) problems.push('ZOHO_ORG_ID must contain digits only.');
  return problems;
}

// One plain sentence for the UI.
function describe(err) {
  if (!err) return '';
  if (err.code === 'not_connected') return "Zoho Books isn't connected. Connect it in Settings.";
  if (err.code === 'expired') return 'The Zoho Books connection has expired. Reconnect it in Settings.';
  return err.message || 'Zoho Books request failed.';
}

function load() {
  return getJSON(KV_KEY);
}
function save(data) {
  setJSON(KV_KEY, data);
}

function newState() {
  return crypto.randomBytes(16).toString('hex');
}

function authUrl(state) {
  const c = config();
  const q = new URLSearchParams({
    scope: SCOPES,
    client_id: c.clientId,
    response_type: 'code',
    redirect_uri: c.redirectUri,
    access_type: 'offline',
    prompt: 'consent',
    state,
  });
  return `${c.servers.accounts}/oauth/v2/auth?${q}`;
}

function networkMessage(err) {
  if (err.code === 'ECONNABORTED' || /timeout/i.test(err.message || '')) return 'Zoho Books did not answer in time. Try again.';
  return "Can't reach Zoho Books. Check the internet connection and try again.";
}

// Exchange the OAuth code, verify the organization and store the tokens.
async function connect(code, accountsServerFromZoho) {
  const c = config();
  const accounts =
    accountsServerFromZoho && ACCOUNTS_RE.test(accountsServerFromZoho) ? accountsServerFromZoho : c.servers.accounts;

  let tokenRes;
  try {
    tokenRes = await axios.post(`${accounts}/oauth/v2/token`, null, {
      params: {
        grant_type: 'authorization_code',
        code,
        client_id: c.clientId,
        client_secret: c.clientSecret,
        redirect_uri: c.redirectUri,
      },
      timeout: TIMEOUT_MS,
    });
  } catch (err) {
    if (err.response) {
      const e = (err.response.data && err.response.data.error) || `HTTP ${err.response.status}`;
      throw new ZohoError(`Zoho refused the sign-in (${e}). Try connecting again.`);
    }
    throw new ZohoError(networkMessage(err));
  }

  const t = tokenRes.data || {};
  if (t.error) throw new ZohoError(`Zoho refused the sign-in (${t.error}). Check the client ID, secret and redirect URI, then try again.`);
  if (!t.refresh_token)
    throw new ZohoError('Zoho did not return a refresh token. Remove the portal under Connected Apps in your Zoho account, then connect again.');

  const apiDomain = t.api_domain && /^https:\/\/[a-z0-9.-]+$/i.test(t.api_domain) ? t.api_domain : c.servers.api;

  // Verify the organization exists for this account.
  let orgs = [];
  try {
    const r = await axios.get(`${apiDomain}/books/v3/organizations`, {
      headers: { Authorization: `Zoho-oauthtoken ${t.access_token}` },
      timeout: TIMEOUT_MS,
    });
    orgs = (r.data && r.data.organizations) || [];
  } catch (err) {
    if (err.response && err.response.data && err.response.data.message)
      throw new ZohoError(`Zoho Books: ${err.response.data.message}`);
    throw new ZohoError(networkMessage(err));
  }
  const org = orgs.find((o) => String(o.organization_id) === c.orgId);
  if (!org) {
    const list = orgs.map((o) => `${o.name} (${o.organization_id})`).join(', ') || 'none';
    throw new ZohoError(`ZOHO_ORG_ID ${c.orgId} was not found in this Zoho account. Available organizations: ${list}.`);
  }

  const now = new Date().toISOString();
  save({
    state: 'connected',
    accessToken: t.access_token,
    refreshToken: t.refresh_token,
    expiresAt: Date.now() + (Number(t.expires_in) || 3600) * 1000,
    accountsServer: accounts,
    apiDomain,
    orgId: c.orgId,
    orgName: org.name,
    connectedAt: now,
    lastCheckedAt: now,
    lastError: null,
  });
  return status();
}

// Single-flight: concurrent callers share one refresh.
let refreshing = null;
function refreshAccessToken() {
  if (!refreshing) {
    refreshing = doRefresh().finally(() => {
      refreshing = null;
    });
  }
  return refreshing;
}

async function doRefresh() {
  const data = load();
  if (!data || !data.refreshToken) throw new ZohoError("Zoho Books isn't connected.", { code: 'not_connected' });
  if (data.state === 'expired') throw new ZohoError('The Zoho Books connection has expired.', { code: 'expired' });
  const c = config();

  let res;
  try {
    res = await axios.post(`${data.accountsServer}/oauth/v2/token`, null, {
      params: {
        grant_type: 'refresh_token',
        refresh_token: data.refreshToken,
        client_id: c.clientId,
        client_secret: c.clientSecret,
      },
      timeout: TIMEOUT_MS,
      validateStatus: () => true,
    });
  } catch (err) {
    // Network problem: never disconnect.
    throw new ZohoError(networkMessage(err));
  }

  const body = res.data || {};
  if (body.error || res.status >= 400) {
    const code = String(body.error || '');
    if (REJECTED_REFRESH.includes(code)) {
      const fresh = load() || data;
      save({ ...fresh, state: 'expired', accessToken: null, lastError: 'Zoho rejected the saved sign-in. Reconnect Zoho Books.' });
      throw new ZohoError('The Zoho Books connection has expired. Reconnect it in Settings.', { code: 'expired' });
    }
    throw new ZohoError(`Zoho could not refresh the sign-in (${code || 'HTTP ' + res.status}). Try again shortly.`);
  }

  const fresh = load() || data;
  const updated = {
    ...fresh,
    state: 'connected',
    accessToken: body.access_token,
    expiresAt: Date.now() + (Number(body.expires_in) || 3600) * 1000,
  };
  save(updated);
  return updated.accessToken;
}

async function getAccessToken() {
  const data = load();
  if (!data) throw new ZohoError("Zoho Books isn't connected.", { code: 'not_connected' });
  if (data.state === 'expired') throw new ZohoError('The Zoho Books connection has expired.', { code: 'expired' });
  if (data.accessToken && data.expiresAt - REFRESH_EARLY_MS > Date.now()) return data.accessToken;
  return refreshAccessToken();
}

// Turn a Zoho API error response into a ZohoError.
function mapApiError(err) {
  if (err instanceof ZohoError) return err;
  if (!err.response) return new ZohoError(networkMessage(err));
  let body = err.response.data;
  if (body && (body instanceof ArrayBuffer || Buffer.isBuffer(body))) {
    try {
      body = JSON.parse(Buffer.from(body).toString('utf8'));
    } catch {
      body = {};
    }
  }
  const msg = (body && body.message) || `HTTP ${err.response.status}`;
  const e = new ZohoError(msg, { status: err.response.status });
  e.zohoCode = body && body.code;
  e.httpStatus = err.response.status;
  return e;
}

// request('GET', '/invoices', {params, data, responseType})
async function request(method, path, opts = {}) {
  const data = load();
  if (!data) throw new ZohoError("Zoho Books isn't connected.", { code: 'not_connected' });
  const base = `${data.apiDomain || config().servers.api}/books/v3`;

  const send = (token) =>
    axios({
      method,
      url: base + path,
      params: { ...(opts.params || {}), organization_id: data.orgId || config().orgId },
      data: opts.data,
      responseType: opts.responseType || 'json',
      headers: { Authorization: `Zoho-oauthtoken ${token}` },
      timeout: TIMEOUT_MS,
    });

  let token = await getAccessToken();
  try {
    return (await send(token)).data;
  } catch (err) {
    if (err.response && err.response.status === 401) {
      token = await refreshAccessToken();
      try {
        return (await send(token)).data;
      } catch (err2) {
        throw mapApiError(err2);
      }
    }
    throw mapApiError(err);
  }
}

// Best-effort revoke, then forget everything.
async function disconnect() {
  const data = load();
  if (data && data.refreshToken && data.accountsServer) {
    try {
      await axios.post(`${data.accountsServer}/oauth/v2/token/revoke`, null, {
        params: { token: data.refreshToken },
        timeout: 10000,
      });
    } catch {
      // ignore: we remove the local tokens either way
    }
  }
  remove(KV_KEY);
  return status();
}

// Cheap call to confirm the connection works.
async function check() {
  const data = load();
  if (!data) return status();
  try {
    await request('GET', `/organizations/${data.orgId}`);
    const fresh = load();
    if (fresh) save({ ...fresh, lastCheckedAt: new Date().toISOString(), lastError: null });
  } catch (err) {
    const fresh = load();
    if (fresh) save({ ...fresh, lastCheckedAt: new Date().toISOString(), lastError: describe(err) });
  }
  return status();
}

function status() {
  const problems = configProblems();
  const data = load();
  if (problems.length) return { state: 'not_configured', problems };
  if (!data) return { state: 'disconnected', problems: [] };
  return {
    state: data.state === 'expired' ? 'expired' : 'connected',
    orgName: data.orgName || null,
    connectedAt: data.connectedAt || null,
    lastCheckedAt: data.lastCheckedAt || null,
    lastError: data.lastError || null,
    problems: [],
  };
}

function isConnected() {
  return status().state === 'connected';
}

// The organization whose history is shown: the one connected (or expired), else null.
function currentOrgId() {
  const data = load();
  return data && data.orgId ? String(data.orgId) : null;
}

let healthTimer = null;
function startHealthCheck() {
  if (healthTimer) return;
  healthTimer = setInterval(() => {
    if (isConnected()) check().catch(() => {});
  }, HEALTH_EVERY_MS);
  healthTimer.unref();
}

module.exports = {
  REGIONS, SCOPES, ZohoError,
  config, configProblems, describe, newState, authUrl, connect,
  refreshAccessToken, getAccessToken, request, disconnect, check, status, isConnected, currentOrgId, startHealthCheck,
};
