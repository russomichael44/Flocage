// User codes and the admin account, kept in Firebase (Cloud Firestore + Authentication) and reached through their
// REST APIs: no SDK, the same calls work on the website, in the Windows app (app:// origin) and in the Android app.
//
// Firestore collection "codes": one document per code, its id is the code without dashes (12 characters).
//   { label: client name, duration: '7d' | '15d' | '1m' | '3m' | '6m' | '12m' | 'unlimited',
//     createdAt: timestamp, expiresAt: timestamp, or null when unlimited }
// Security rules (firestore.rules): anyone may read ONE code whose exact value they know (the code is the secret),
// only the admin account may list, create or delete codes. The admin password lives only in Firebase Authentication.

export const PROJECT_ID = import.meta.env.VITE_FIREBASE_PROJECT_ID || 'flocagestudio';
export const SITE_URL = `https://${PROJECT_ID}.web.app`;
export const ADMIN_EMAIL = 'admin@flocagestudio.web.app'; // must match firestore.rules
export const DURATIONS = ['7d', '15d', '1m', '3m', '6m', '12m', 'unlimited'];
export const CODE_LEN = 12;
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 32 signs, no I/1 or O/0 to misread

export class CloudError extends Error {
  // kind: offline | config | denied | password | toomany | authoff | session | exists | server
  constructor(kind, message) { super(message || kind); this.kind = kind; }
}

// ------------------------------------------------------------------------------------------------- codes
export const normalizeCode = (s) => String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
export const formatCode = (id) => id.replace(/(.{4})(?=.)/g, '$1-');
export const isExpired = (rec, now = Date.now()) => rec?.expiresAt != null && rec.expiresAt <= now;
export function randomCode() {
  const b = crypto.getRandomValues(new Uint8Array(CODE_LEN));
  return Array.from(b, (x) => ALPHABET[x & 31]).join('');
}
// end of validity from a start date (months follow the calendar: 31 January + 1 month = end of February)
export function expiryFor(duration, from = new Date()) {
  if (duration === 'unlimited') return null;
  const n = parseInt(duration, 10);
  const e = new Date(from);
  if (duration.endsWith('d')) e.setDate(e.getDate() + n);
  else { const day = e.getDate(); e.setMonth(e.getMonth() + n); if (e.getDate() < day) e.setDate(0); }
  return e;
}

// --------------------------------------------------------------------------------------------- HTTP helper
async function call(url, { method = 'GET', json, form, token, timeout = 12000 } = {}) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeout);
  const headers = {};
  let body;
  if (json) { headers['Content-Type'] = 'application/json'; body = JSON.stringify(json); }
  if (form) { headers['Content-Type'] = 'application/x-www-form-urlencoded'; body = new URLSearchParams(form).toString(); }
  if (token) headers.Authorization = `Bearer ${token}`;
  let res;
  try { res = await fetch(url, { method, headers, body, signal: ctl.signal, cache: 'no-store' }); }
  catch { throw new CloudError('offline'); }
  finally { clearTimeout(timer); }
  let data = null;
  try { data = await res.json(); } catch { /* empty or not JSON */ }
  return { ok: res.ok, status: res.status, data, message: data?.error?.message || '' };
}

// ------------------------------------------------------------------------------------- Firebase settings
// The project id is known at build time. The public API key (only needed for the admin sign-in) comes from
// firebase-config.json written by the build (scripts/firebase-config.mjs), or from the Hosting reserved URL.
const CFG_KEY = 'fs.firebase';
let cfgPromise = null;
export function getConfig() {
  if (!cfgPromise) cfgPromise = loadConfig().then((c) => { if (!c.apiKey) cfgPromise = null; return c; });
  return cfgPromise;
}
async function loadConfig() {
  const env = import.meta.env;
  if (env.VITE_FIREBASE_API_KEY) return { projectId: PROJECT_ID, apiKey: env.VITE_FIREBASE_API_KEY };
  const read = async (url, timeout) => {
    try {
      const r = await call(url, { timeout });
      if (r.ok && r.data?.apiKey && r.data?.projectId) return { projectId: r.data.projectId, apiKey: r.data.apiKey };
    } catch { /* next source */ }
    return null;
  };
  const keep = (c) => { localStorage.setItem(CFG_KEY, JSON.stringify(c)); return c; };
  let c = await read('./firebase-config.json', 4000);
  if (!c && /\.(web\.app|firebaseapp\.com)$/.test(location.hostname)) c = await read('/__/firebase/init.json', 6000);
  if (c) return keep(c);
  try { c = JSON.parse(localStorage.getItem(CFG_KEY) || 'null'); } catch { c = null; }
  if (c?.apiKey) return c;
  c = await read(`${SITE_URL}/__/firebase/init.json`, 6000);
  return c ? keep(c) : { projectId: PROJECT_ID, apiKey: null };
}

// ------------------------------------------------------------------------------------------- Firestore
const docs = (projectId, path) => `https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/documents${path}`;
function toFields(o) {
  const f = {};
  for (const [k, v] of Object.entries(o)) {
    f[k] = v === null || v === undefined ? { nullValue: null } : v instanceof Date ? { timestampValue: v.toISOString() } : { stringValue: String(v) };
  }
  return f;
}
function fromDoc(doc) {
  const f = doc.fields || {};
  const val = (x) => (!x ? null : 'stringValue' in x ? x.stringValue : 'timestampValue' in x ? Date.parse(x.timestampValue) : null);
  return { id: doc.name.split('/').pop(), label: val(f.label) || '', duration: val(f.duration) || '', createdAt: val(f.createdAt), expiresAt: val(f.expiresAt) };
}
function fsError(r) {
  if (r.status === 404) return new CloudError('config', r.message); // no Firestore database yet
  if (r.status === 401) return new CloudError('session', r.message);
  if (r.status === 403) return new CloudError('denied', r.message);
  if (r.status === 409) return new CloudError('exists', r.message);
  return new CloudError('server', r.message || `HTTP ${r.status}`);
}
// 404 is both "Document \"projects/…/databases/(default)/documents/codes/X\" not found." (unknown code) and
// "The database (default) does not exist for project …" (Firestore not created yet)
const missingDoc = (r) => r.status === 404 && !/does not exist/i.test(r.message);

// public check of one code: the record, or null when the code does not exist
export async function lookupCode(input) {
  const id = normalizeCode(input);
  if (id.length !== CODE_LEN) return null;
  const { projectId, apiKey } = await getConfig();
  let r = await call(docs(projectId, `/codes/${id}`));
  if (r.status === 403 && apiKey) r = await call(docs(projectId, `/codes/${id}?key=${encodeURIComponent(apiKey)}`));
  if (r.ok) return fromDoc(r.data);
  if (missingDoc(r)) return null;
  const e = fsError(r);
  if (e.kind === 'denied') e.kind = 'config'; // the rules are not published yet
  throw e;
}

// ------------------------------------------------------------------------------------------ admin account
let session = null; // { idToken, refreshToken, exp } in memory only: the password is asked again at each launch
export const isAdmin = () => !!session;
export const adminSignOut = () => { session = null; };

function authError(r) {
  const m = r.message;
  if (/INVALID_LOGIN_CREDENTIALS|INVALID_PASSWORD|EMAIL_NOT_FOUND|MISSING_PASSWORD|USER_DISABLED/.test(m)) return new CloudError('password', m);
  if (/TOO_MANY_ATTEMPTS/.test(m)) return new CloudError('toomany', m);
  if (/OPERATION_NOT_ALLOWED|CONFIGURATION_NOT_FOUND|PASSWORD_LOGIN_DISABLED/.test(m)) return new CloudError('authoff', m);
  if (/API.?KEY|API key/i.test(m)) return new CloudError('config', m);
  return new CloudError('server', m || `HTTP ${r.status}`);
}

export async function adminSignIn(password) {
  const { apiKey } = await getConfig();
  if (!apiKey) throw new CloudError('config', 'Firebase API key not found');
  const r = await call(`https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${encodeURIComponent(apiKey)}`, {
    method: 'POST', json: { email: ADMIN_EMAIL, password, returnSecureToken: true },
  });
  if (!r.ok) throw authError(r);
  session = { idToken: r.data.idToken, refreshToken: r.data.refreshToken, exp: Date.now() + (+r.data.expiresIn || 3600) * 1000 };
}

async function token() {
  if (!session) throw new CloudError('session');
  if (Date.now() > session.exp - 120000) {
    const { apiKey } = await getConfig();
    const r = await call(`https://securetoken.googleapis.com/v1/token?key=${encodeURIComponent(apiKey)}`, {
      method: 'POST', form: { grant_type: 'refresh_token', refresh_token: session.refreshToken },
    });
    if (!r.ok) { session = null; throw new CloudError('session', r.message); }
    session = { idToken: r.data.id_token, refreshToken: r.data.refresh_token, exp: Date.now() + (+r.data.expires_in || 3600) * 1000 };
  }
  return session.idToken;
}

export async function listCodes() {
  const { projectId } = await getConfig();
  const out = [];
  let page = '';
  do {
    const r = await call(docs(projectId, `/codes?pageSize=300${page ? '&pageToken=' + encodeURIComponent(page) : ''}`), { token: await token() });
    if (!r.ok) throw fsError(r);
    for (const d of r.data?.documents || []) out.push(fromDoc(d));
    page = r.data?.nextPageToken || '';
  } while (page);
  return out.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
}

export async function createCode({ label = '', duration }) {
  if (!DURATIONS.includes(duration)) throw new CloudError('server', 'bad duration');
  const { projectId } = await getConfig();
  for (let attempt = 0; attempt < 5; attempt++) {
    const id = randomCode();
    const now = new Date();
    const r = await call(docs(projectId, `/codes?documentId=${id}`), {
      method: 'POST', token: await token(),
      json: { fields: toFields({ label: label.trim(), duration, createdAt: now, expiresAt: expiryFor(duration, now) }) },
    });
    if (r.ok) return fromDoc(r.data);
    if (r.status !== 409) throw fsError(r); // 409: this code already exists, draw another one
  }
  throw new CloudError('server', 'could not draw a free code');
}

export async function deleteCode(id) {
  const { projectId } = await getConfig();
  const r = await call(docs(projectId, `/codes/${normalizeCode(id)}`), { method: 'DELETE', token: await token() });
  if (!r.ok) throw fsError(r);
}
