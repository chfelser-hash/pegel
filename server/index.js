// Pegel – Monatsbudgets mit Füllstand. Server ohne externe Abhängigkeiten (nur Node.js >= 20),
// Aufbau wie Kässeli, Reel und Lvl. Eigene Konten (nur auf Einladung): darf über das Internet erreichbar sein.
// Jede Person sieht ausschliesslich ihre eigenen Budgets und Ausgaben – auch Admins sehen die anderer nicht.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { Store, isDate, MAX_AMOUNT } from './store.js';
import { hashPassword, checkPassword, setupCode, sameCode, cleanName, cleanPassword, nameKey, token, sha256, newId, readCookie, sessionCookie, clientIp, isHttps, createLimiter, COOKIE, SESSION_DAYS, INVITE_DAYS } from './auth.js';
import { createUpdater, parseChangelog } from './update.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PUBLIC = path.join(ROOT, 'public');
const DATA_DIR = path.resolve(process.env.DATA_DIR || path.join(ROOT, 'data'));
const PORT = Number(process.env.PORT || 8088);
const HOST = process.env.HOST || '0.0.0.0';
const VERSION = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')).version;
let CHANGELOG = [];
try { CHANGELOG = parseChangelog(fs.readFileSync(path.join(ROOT, 'CHANGELOG.md'), 'utf8')); } catch { /* ohne */ }
const VERSION_DATE = CHANGELOG.find((x) => x.version === VERSION)?.date || '';
const updater = createUpdater({ root: process.env.UPDATE_ROOT || ROOT, version: VERSION, enabled: process.env.UPDATE_ENABLED !== 'false' });
const RESTART_ON_UPDATE = process.env.RESTART_ON_UPDATE === 'true';
const MAX_FAILS = Number(process.env.LOGIN_MAX_FAILS || 10); // pro Adresse; pro Name das Dreifache
const MAX_BUDGETS = 60, MAX_EXPENSES = 50_000;
const BOOT = newId(); // nach einem Neustart laden alle Geräte einmal frisch

const store = new Store(DATA_DIR);

const MIME = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.webmanifest': 'application/manifest+json', '.svg': 'image/svg+xml', '.png': 'image/png', '.txt': 'text/plain; charset=utf-8',
};

// ---------- Hilfsfunktionen ----------
const httpError = (status, message) => Object.assign(new Error(message), { status });

function send(req, res, status, body, headers = {}) {
  const isObj = body !== null && typeof body === 'object';
  let buf = Buffer.from(isObj ? JSON.stringify(body) : String(body));
  const h = { 'Content-Type': isObj ? 'application/json; charset=utf-8' : 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', ...headers };
  if (buf.length > 2048 && /\bgzip\b/.test(String(req.headers['accept-encoding'] || ''))) { buf = zlib.gzipSync(buf); h['Content-Encoding'] = 'gzip'; }
  res.writeHead(status, h);
  res.end(buf);
}

function readBody(req, limit = 16 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => { size += c.length; if (size <= limit) chunks.push(c); });
    req.on('end', () => {
      if (size > limit) return reject(httpError(413, 'Zu gross'));
      if (!size) return resolve({});
      try {
        const v = JSON.parse(Buffer.concat(chunks).toString('utf8'));
        resolve(v && typeof v === 'object' ? v : {});
      } catch { reject(httpError(400, 'Ungültiges JSON')); }
    });
    req.on('error', reject);
  });
}

/** Heutiges Datum in der Schweiz */
const today = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Zurich' }).format(new Date());

// ---------- Konten und Sitzungen ----------
// Beim allerersten Start (noch kein Konto): Einrichtungscode ins Protokoll – nur wer Zugriff auf die NAS hat, sieht ihn
let SETUP_CODE = store.data.users.length ? null : setupCode();
const limiter = createLimiter();

const userOf = (id) => store.data.users.find((u) => u.id === id) || null;
const userByName = (n) => store.data.users.find((u) => nameKey(u.name) === nameKey(n)) || null;
const me = (u) => ({ id: u.id, name: u.name, admin: u.admin });

/** Angemeldetes Konto aus dem Cookie (oder null) */
function sessionOf(req) {
  const t = readCookie(req, COOKIE);
  if (!t) return {};
  const hash = sha256(t);
  const session = store.data.sessions.find((x) => x.hash === hash);
  if (!session || session.expires < Date.now()) return {};
  const user = userOf(session.userId);
  if (user && Date.now() - (user.lastSeen || 0) > 3600e3) { user.lastSeen = Date.now(); store.save(); }
  return { user, session, token: t };
}

/** Neue Sitzung anlegen und als Cookie setzen */
function login(req, user) {
  const t = token();
  store.mutate((d) => {
    d.sessions = d.sessions.filter((x) => x.expires > Date.now());
    d.sessions.push({ hash: sha256(t), userId: user.id, expires: Date.now() + SESSION_DAYS * 864e5 });
  });
  return sessionCookie(req, t);
}

function addUser(name, cred, admin = false) {
  if (userByName(name)) throw httpError(409, 'Diesen Namen gibt es schon');
  const u = { id: newId(), name, ...cred, admin, createdAt: Date.now(), lastSeen: Date.now(), rev: 1, budgets: [], expenses: [] };
  store.data.users.push(u);
  return u;
}

function invite(userId, note) {
  const t = token(24);
  store.mutate((d) => {
    d.invites = d.invites.filter((i) => i.expires > Date.now() && !(userId && i.userId === userId));
    d.invites.push({ id: newId(), hash: sha256(t), userId, note: String(note || '').trim().slice(0, 40), createdAt: Date.now(), expires: Date.now() + INVITE_DAYS * 864e5 });
  });
  return t;
}
const findInvite = (t) => store.data.invites.find((i) => i.hash === sha256(t) && i.expires > Date.now());

const isLocal = (req) => ['127.0.0.1', '::1'].includes(String(req.socket.remoteAddress || '').replace(/^::ffff:/, ''))
  && !req.headers['cf-connecting-ip'] && !req.headers['x-forwarded-for'];

// ---------- Budgets und Ausgaben prüfen ----------
const text = (v, max, what) => {
  const s = String(v ?? '').replace(/[\p{Cc}]/gu, ' ').trim().replace(/\s+/g, ' ');
  if (s.length > max) throw httpError(400, `${what}: höchstens ${max} Zeichen`);
  return s;
};
function cleanBudget(b) {
  const name = text(b.name, 30, 'Name');
  if (!name) throw httpError(400, 'Name fehlt');
  if (!Number.isSafeInteger(b.limit) || b.limit <= 0 || b.limit > MAX_AMOUNT) throw httpError(400, 'Betrag pro Monat ungültig');
  return { name, icon: text(b.icon, 16, 'Symbol'), limit: b.limit };
}
/** Neues Monatsbudget gilt ab diesem Monat – vergangene Monate behalten ihren Betrag */
function setLimit(budget, amount) {
  const from = today().slice(0, 7);
  budget.limits = budget.limits.filter((l) => l.from < from);
  if (budget.limits.at(-1)?.amount !== amount) budget.limits.push({ from, amount });
}
function cleanExpense(user, b, old = null) {
  const budget = user.budgets.find((x) => x.id === b.budget);
  if (!budget) throw httpError(400, 'Dieses Budget gibt es nicht mehr');
  if (budget.archived && old?.budget !== budget.id) throw httpError(400, `«${budget.name}» ist beendet`);
  if (!Number.isSafeInteger(b.amount) || b.amount === 0 || Math.abs(b.amount) > MAX_AMOUNT) throw httpError(400, 'Betrag ungültig');
  const max = `${Number(today().slice(0, 4)) + 1}-12-31`;
  if (!isDate(b.date) || b.date < '2000-01-01' || b.date > max) throw httpError(400, 'Datum ungültig');
  return { budget: budget.id, amount: b.amount, date: b.date, note: text(b.note, 80, 'Notiz') };
}
const mine = (rows, id, what) => {
  const r = rows.find((x) => x.id === id);
  if (!r) throw httpError(404, `${what} nicht gefunden`);
  return r;
};

// ---------- API ----------
async function api(req, res, url) {
  const method = req.method;
  const p = url.pathname;
  const ip = 'ip:' + clientIp(req);
  const ok = (body = { ok: true }, headers) => send(req, res, 200, body, headers);

  // Schutz gegen Cross-Site-Requests: alle schreibenden Aufrufe brauchen diesen Header
  if (method !== 'GET' && req.headers['x-pegel'] !== '1') throw httpError(403, 'Fehlender Header');

  const { user, session, token: sessionToken } = sessionOf(req);

  // ----- ohne Anmeldung -----
  if (p === '/api/status' && method === 'GET') {
    const headers = {};
    // Sitzung bei Benutzung verlängern (höchstens einmal pro Tag)
    if (user && session.expires - Date.now() < (SESSION_DAYS - 1) * 864e5) {
      session.expires = Date.now() + SESSION_DAYS * 864e5;
      store.save();
      headers['Set-Cookie'] = sessionCookie(req, sessionToken);
    }
    return ok({ needsSetup: !store.data.users.length, me: user ? me(user) : null, version: user || !store.data.users.length ? VERSION : undefined }, headers);
  }
  if (p === '/api/setup' && method === 'POST') {
    const b = await readBody(req);
    if (store.data.users.length) throw httpError(403, 'Pegel ist bereits eingerichtet');
    const undo = limiter.attempt({ [ip]: MAX_FAILS });
    if (!sameCode(b.code, SETUP_CODE)) throw httpError(403, 'Einrichtungscode falsch – er steht im Protokoll der NAS (sudo docker logs pegel)');
    undo();
    const name = cleanName(b.name);
    const cred = await hashPassword(cleanPassword(b.password, name));
    if (store.data.users.length) throw httpError(403, 'Pegel ist bereits eingerichtet');
    const u = addUser(name, cred, true);
    SETUP_CODE = null;
    console.log('Pegel: eingerichtet');
    return ok({ me: me(u) }, { 'Set-Cookie': login(req, u) });
  }
  if (p === '/api/login' && method === 'POST') {
    const b = await readBody(req);
    const undo = limiter.attempt({ [ip]: MAX_FAILS, ['name:' + nameKey(b.name)]: MAX_FAILS * 3 });
    const u = userByName(b.name);
    if (!(await checkPassword(String(b.password ?? '').slice(0, 200), u)) || !userOf(u.id)) throw httpError(401, 'Name oder Passwort falsch');
    undo();
    return ok({ me: me(u) }, { 'Set-Cookie': login(req, u) });
  }
  if (p === '/api/logout' && method === 'POST') {
    if (session) store.mutate((d) => { d.sessions = d.sessions.filter((x) => x !== session); });
    return ok(undefined, { 'Set-Cookie': sessionCookie(req, null) });
  }
  let m = p.match(/^\/api\/invite\/([\w-]{16,64})$/);
  if (m && (method === 'GET' || method === 'POST')) {
    const b = method === 'POST' ? await readBody(req) : null;
    const undo = limiter.attempt({ [ip]: MAX_FAILS });
    const gone = () => httpError(404, 'Dieser Einladungslink ist ungültig oder abgelaufen');
    if (!findInvite(m[1])) throw gone();
    undo();
    const target = userOf(findInvite(m[1]).userId);
    if (method === 'GET') return ok({ kind: target ? 'reset' : 'new', name: target?.name || '' });
    const name = target ? target.name : cleanName(b.name);
    if (!target && userByName(name)) throw httpError(409, 'Diesen Namen gibt es schon');
    const cred = await hashPassword(cleanPassword(b.password, name));
    const inv = findInvite(m[1]); // nochmals: der Link gilt nur einmal, auch bei gleichzeitigen Anfragen
    if (!inv) throw gone();
    let u = target;
    if (u) {
      Object.assign(u, cred);
      store.data.sessions = store.data.sessions.filter((x) => x.userId !== u.id); // überall abmelden
    } else u = addUser(name, cred);
    store.data.invites = store.data.invites.filter((i) => i !== inv);
    return ok({ me: me(u) }, { 'Set-Cookie': login(req, u) });
  }
  // Notfall: Admin-Passwort vergessen → nur direkt auf der NAS (docker exec … reset-admin.js)
  if (p === '/api/local/reset-admin' && method === 'POST') {
    if (!isLocal(req)) throw httpError(403, 'Nur direkt auf dem Server möglich');
    const admin = store.data.users.find((u) => u.admin);
    if (!admin) throw httpError(404, 'Noch kein Admin – Pegel ist noch nicht eingerichtet');
    return ok({ name: admin.name, path: '/#einladung/' + invite(admin.id, 'Notfall') });
  }

  // ----- ab hier nur angemeldet; alles bezieht sich auf das eigene Konto -----
  if (!user) throw httpError(401, 'Bitte anmelden');
  const change = (fn) => store.mutate(() => { user.rev++; return fn(); });
  const rev = () => `${BOOT}-${user.rev}`;

  if (p === '/api/data' && method === 'GET') {
    if (url.searchParams.get('rev') === rev()) return ok({ rev: rev(), same: true });
    return ok({ rev: rev(), version: VERSION, versionDate: VERSION_DATE, me: me(user), budgets: user.budgets, expenses: user.expenses });
  }
  if (p === '/api/me/password' && method === 'PUT') {
    const b = await readBody(req);
    const undo = limiter.attempt({ [ip]: MAX_FAILS, ['pw:' + user.id]: MAX_FAILS });
    if (!(await checkPassword(String(b.old ?? '').slice(0, 200), user))) throw httpError(400, 'Bisheriges Passwort falsch');
    undo();
    const cred = await hashPassword(cleanPassword(b.password, user.name));
    store.mutate((d) => {
      Object.assign(user, cred);
      d.sessions = d.sessions.filter((x) => x.userId !== user.id || x === session); // andere Geräte abmelden
    });
    return ok();
  }

  // ----- Budgets -----
  if (p === '/api/budgets' && method === 'POST') {
    const b = cleanBudget(await readBody(req));
    if (user.budgets.length >= MAX_BUDGETS) throw httpError(400, 'Zu viele Budgets');
    const budget = { id: newId(), name: b.name, icon: b.icon, limits: [{ from: today().slice(0, 7), amount: b.limit }], archived: null };
    change(() => user.budgets.push(budget));
    return ok(budget);
  }
  if (p === '/api/budgets/order' && method === 'PUT') {
    const { ids } = await readBody(req);
    if (!Array.isArray(ids)) throw httpError(400, 'Reihenfolge ungültig');
    const pos = new Map(ids.map((id, i) => [id, i]));
    change(() => user.budgets.sort((a, b) => (pos.get(a.id) ?? 999) - (pos.get(b.id) ?? 999)));
    return ok();
  }
  m = p.match(/^\/api\/budgets\/(\w{12})$/);
  if (m && method === 'PUT') {
    const raw = await readBody(req);
    const budget = mine(user.budgets, m[1], 'Budget');
    if (typeof raw.archived === 'boolean') {
      change(() => { budget.archived = raw.archived ? today().slice(0, 7) : null; });
    } else {
      const b = cleanBudget(raw);
      change(() => { budget.name = b.name; budget.icon = b.icon; setLimit(budget, b.limit); });
    }
    return ok(budget);
  }
  if (m && method === 'DELETE') {
    const budget = mine(user.budgets, m[1], 'Budget');
    change(() => {
      user.budgets = user.budgets.filter((b) => b !== budget);
      user.expenses = user.expenses.filter((e) => e.budget !== budget.id);
    });
    return ok();
  }

  // ----- Ausgaben -----
  if (p === '/api/expenses' && method === 'POST') {
    const b = await readBody(req);
    // Die Kennung vergibt das Handy: kommt dieselbe Ausgabe nach einem Funkloch zweimal an, zählt sie nur einmal
    if (!/^[\w-]{8,40}$/.test(String(b.id || ''))) throw httpError(400, 'Kennung ungültig');
    const known = user.expenses.find((e) => e.id === b.id);
    if (known) return ok(known);
    if (user.expenses.length >= MAX_EXPENSES) throw httpError(400, 'Zu viele Ausgaben');
    const e = { id: b.id, ...cleanExpense(user, b), at: Date.now() };
    change(() => user.expenses.push(e));
    return ok(e);
  }
  m = p.match(/^\/api\/expenses\/([\w-]{8,40})$/);
  if (m && method === 'PUT') {
    const b = await readBody(req);
    const e = mine(user.expenses, m[1], 'Ausgabe');
    const next = cleanExpense(user, b, e);
    change(() => Object.assign(e, next));
    return ok(e);
  }
  if (m && method === 'DELETE') {
    const e = mine(user.expenses, m[1], 'Ausgabe');
    change(() => { user.expenses = user.expenses.filter((x) => x !== e); });
    return ok();
  }

  // ----- ab hier nur Admins (Konten verwalten, aktualisieren – ohne Einblick in fremde Budgets) -----
  if (!user.admin) throw httpError(403, 'Nur für Admins');

  if (p === '/api/users' && method === 'GET') {
    return ok({
      users: store.data.users.map((u) => ({ id: u.id, name: u.name, admin: u.admin, createdAt: u.createdAt, lastSeen: u.lastSeen })),
      invites: store.data.invites.filter((i) => i.expires > Date.now()).map((i) => ({ id: i.id, name: userOf(i.userId)?.name || null, note: i.note, expires: i.expires })),
    });
  }
  if (p === '/api/invites' && method === 'POST') {
    const b = await readBody(req);
    if (b.userId && !userOf(b.userId)) throw httpError(404, 'Konto nicht gefunden');
    return ok({ token: invite(b.userId || null, b.note), days: INVITE_DAYS });
  }
  m = p.match(/^\/api\/invites\/(\w{12})$/);
  if (m && method === 'DELETE') {
    const inv = mine(store.data.invites, m[1], 'Einladung');
    store.mutate((d) => { d.invites = d.invites.filter((i) => i !== inv); });
    return ok();
  }
  m = p.match(/^\/api\/users\/(\w{12})$/);
  if (m && (method === 'PUT' || method === 'DELETE')) {
    const b = await readBody(req);
    const u = mine(store.data.users, m[1], 'Konto');
    const last = u.admin && store.data.users.filter((x) => x.admin).length === 1;
    if (method === 'PUT') {
      if (typeof b.admin !== 'boolean') throw httpError(400, 'admin: true oder false');
      if (!b.admin && last) throw httpError(400, 'Der letzte Admin kann nicht entfernt werden');
      store.mutate(() => { u.admin = b.admin; u.rev++; });
      return ok();
    }
    if (last) throw httpError(400, 'Der letzte Admin kann nicht gelöscht werden');
    store.mutate((d) => {
      d.users = d.users.filter((x) => x !== u);
      d.sessions = d.sessions.filter((x) => x.userId !== u.id);
      d.invites = d.invites.filter((x) => x.userId !== u.id);
    });
    return ok();
  }

  if (p === '/api/update' && method === 'GET') return ok(await updater.check());
  if (p === '/api/update' && method === 'POST') {
    const b = await readBody(req);
    const backup = store.snapshot('vor-update-' + String(b.version || '').replace(/[^\d.]/g, '').slice(0, 20));
    const r = await updater.apply(b.version);
    ok({ ...r, backup, restart: RESTART_ON_UPDATE });
    // Docker startet den Container neu (restart: unless-stopped) – mit dem neuen Programmcode
    if (RESTART_ON_UPDATE) setTimeout(() => process.exit(0), 500);
    return;
  }

  throw httpError(404, 'Unbekannter API-Aufruf');
}

// ---------- Statische Dateien ----------
function serveStatic(req, res, url) {
  let rel;
  try { rel = decodeURIComponent(url.pathname); } catch { return send(req, res, 400, 'Ungültige Adresse'); }
  if (rel.includes('\0')) return send(req, res, 400, 'Ungültige Adresse');
  if (rel === '/' || !path.extname(rel)) rel = '/index.html';
  const file = path.normalize(path.join(PUBLIC, rel));
  if (!file.startsWith(PUBLIC + path.sep)) return send(req, res, 403, 'Verboten');
  fs.readFile(file, (err, buf) => {
    if (err) return send(req, res, 404, 'Nicht gefunden');
    // Service Worker: Cache-Name an die Version koppeln → jede neue Version lädt die Oberfläche frisch
    if (rel === '/sw.js') buf = Buffer.from(buf.toString('utf8').replaceAll('__VERSION__', VERSION));
    const etag = '"' + crypto.createHash('sha1').update(buf).digest('base64url') + '"';
    const headers = { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache', ETag: etag };
    if (req.headers['if-none-match'] === etag) { res.writeHead(304, headers); return res.end(); }
    res.writeHead(200, headers);
    res.end(buf);
  });
}

const server = http.createServer(async (req, res) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Referrer-Policy', 'no-referrer');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=()');
  // Nichts von fremden Servern, keine eingebetteten Skripte oder Stile
  res.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self' data:; style-src 'self'; script-src 'self'; connect-src 'self'; manifest-src 'self'; worker-src 'self'; base-uri 'none'; form-action 'self'; frame-ancestors 'none'");
  if (isHttps(req)) res.setHeader('Strict-Transport-Security', 'max-age=15552000');
  try {
    const url = new URL(req.url, 'http://localhost');
    if (url.pathname.startsWith('/api/')) await api(req, res, url);
    else if (req.method === 'GET' || req.method === 'HEAD') serveStatic(req, res, url);
    else throw httpError(405, 'Nicht erlaubt');
  } catch (e) {
    const status = e.status || (e.code === 'ERR_INVALID_URL' ? 400 : 500);
    if (status === 500) console.error(e);
    if (!res.headersSent) send(req, res, status, { error: status === 500 ? 'Interner Fehler' : e.message });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`Pegel läuft auf http://localhost:${PORT}  (Daten: ${DATA_DIR})`);
  if (SETUP_CODE) console.log(`Pegel: noch nicht eingerichtet – Einrichtungscode: ${SETUP_CODE}`);
});

// Sauber beenden (Docker stop, Ctrl+C): laufende Anfragen fertig, dann aus
for (const sig of ['SIGTERM', 'SIGINT']) {
  process.on(sig, () => {
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 2000).unref();
  });
}

export { server, store };
