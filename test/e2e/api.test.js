// Jeder API-Aufruf mit Erfolgs- und Fehlerfällen, vor allem: niemand sieht oder ändert fremde Daten
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { startServer, apiClient, PASSWORD } from './helpers.js';

let srv, admin, friend, budget;
const data = async (api) => (await api('GET', '/api/data')).data;
const day = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Zurich' }).format(new Date());
const exp = (id, x = {}) => ({ id: 'ausgabe-' + id, budget: budget.id, amount: 1250, date: day, note: 'Test', ...x });

before(async () => { srv = await startServer(); });
after(() => srv.stop());

test('Einrichten nur mit dem Code aus dem Protokoll, und nur einmal', async () => {
  const anon = apiClient(srv.base);
  assert.equal((await anon('GET', '/api/status')).data.needsSetup, true);
  assert.equal((await anon('POST', '/api/setup', { code: 'FALSCH22', name: 'Admin', password: PASSWORD })).status, 403);
  assert.equal((await anon('POST', '/api/setup', { code: srv.setupCode(), name: 'Admin', password: 'kurz' })).status, 400);
  assert.equal((await anon('POST', '/api/local/reset-admin')).status, 404);
  admin = await srv.setupAdmin();
  assert.equal((await anon('POST', '/api/setup', { code: srv.setupCode(), name: 'Zweiter', password: PASSWORD })).status, 403);
  const st = (await anon('GET', '/api/status')).data;
  assert.deepEqual(st, { needsSetup: false, me: null }, 'ohne Anmeldung keine Version und keine Namen');
});

test('Ohne Anmeldung ist alles zu', async () => {
  const anon = apiClient(srv.base);
  for (const [m, u] of [['GET', '/api/data'], ['POST', '/api/budgets'], ['PUT', '/api/budgets/order'], ['POST', '/api/expenses'], ['DELETE', '/api/expenses/ausgabe-1'], ['PUT', '/api/me/password'], ['GET', '/api/users'], ['POST', '/api/invites'], ['GET', '/api/update'], ['POST', '/api/update'], ['GET', '/api/gibtsnicht']]) {
    assert.equal((await anon(m, u, m === 'GET' ? undefined : {})).status, 401, `${m} ${u}`);
  }
  assert.equal((await admin('POST', '/api/budgets', {}, { 'X-Pegel': '' })).status, 403, 'ohne eigenen Header (fremde Webseite)');
});

test('Budgets: anlegen, ändern, prüfen, ordnen', async () => {
  const r = await admin('POST', '/api/budgets', { name: '  Kosmetik ', icon: '💄', limit: 20000 });
  assert.equal(r.status, 200);
  budget = r.data;
  assert.equal(budget.name, 'Kosmetik');
  for (const b of [{ name: '', limit: 1 }, { name: 'x'.repeat(31), limit: 1 }, { name: 'X', limit: 0 }, { name: 'X', limit: 1.5 }, { name: 'X', limit: '5' }, { name: 'X', limit: 1e12 }]) assert.equal((await admin('POST', '/api/budgets', b)).status, 400, JSON.stringify(b));
  const second = (await admin('POST', '/api/budgets', { name: 'Kleider', limit: 10000 })).data;
  await admin('PUT', '/api/budgets/order', { ids: [second.id, budget.id] });
  assert.deepEqual((await data(admin)).budgets.map((b) => b.name), ['Kleider', 'Kosmetik']);
  assert.equal((await admin('PUT', '/api/budgets/order', {})).status, 400);
  const c = (await admin('PUT', `/api/budgets/${budget.id}`, { name: 'Kosmetik', icon: '💄', limit: 15000 })).data;
  assert.deepEqual(c.limits, [{ from: day.slice(0, 7), amount: 15000 }]);
  // Budget aus einem früheren Monat: der alte Betrag bleibt stehen
  srv.mod.store.data.users[0].budgets.find((b) => b.id === budget.id).limits = [{ from: '2020-01', amount: 15000 }];
  assert.deepEqual((await admin('PUT', `/api/budgets/${budget.id}`, { name: 'Kosmetik', icon: '💄', limit: 20000 })).data.limits, [{ from: '2020-01', amount: 15000 }, { from: day.slice(0, 7), amount: 20000 }]);
  assert.equal((await admin('PUT', '/api/budgets/000000000000', { name: 'X', limit: 1 })).status, 404);
});

test('Ausgaben: erfassen (doppelt gesendet zählt einmal), ändern, löschen, prüfen', async () => {
  assert.equal((await admin('POST', '/api/expenses', exp(1))).status, 200);
  assert.equal((await admin('POST', '/api/expenses', exp(1))).status, 200);
  assert.equal((await data(admin)).expenses.length, 1);
  for (const x of [{ amount: 0 }, { amount: 1.5 }, { amount: '5' }, { amount: 1e12 }, { date: '2026-02-30' }, { date: '1999-01-01' }, { date: '2999-01-01' }, { budget: 'weg' }, { note: 'x'.repeat(81) }, { id: '../x' }, { id: null }]) assert.equal((await admin('POST', '/api/expenses', exp('neu', x))).status, 400, JSON.stringify(x));
  assert.equal((await admin('PUT', '/api/expenses/ausgabe-1', exp(1, { amount: -500, note: '' }))).data.amount, -500, 'Rückerstattung');
  assert.equal((await admin('PUT', '/api/expenses/gibtsnicht', exp(1))).status, 404);
  await admin('POST', '/api/expenses', exp(2));
  assert.equal((await admin('DELETE', '/api/expenses/ausgabe-2')).status, 200);
  assert.equal((await admin('DELETE', '/api/expenses/ausgabe-2')).status, 404);
  const d = await data(admin);
  assert.equal((await admin('GET', '/api/data?rev=' + d.rev)).data.same, true);
  assert.equal((await admin('POST', '/api/expenses', '{kaputt')).status, 400);
  assert.equal((await admin('POST', '/api/expenses', exp(3, { note: 'x'.repeat(20000) }))).status, 413);
});

test('Beendetes Budget: Verlauf bleibt, nichts Neues; wieder aufnehmen', async () => {
  await admin('PUT', `/api/budgets/${budget.id}`, { archived: true });
  assert.equal((await admin('POST', '/api/expenses', exp(4))).status, 400);
  assert.equal((await admin('PUT', '/api/expenses/ausgabe-1', exp(1, { amount: 700 }))).status, 200);
  assert.equal((await data(admin)).expenses.length, 1);
  await admin('PUT', `/api/budgets/${budget.id}`, { archived: false });
  assert.equal((await data(admin)).budgets.find((b) => b.id === budget.id).archived, null);
});

test('Einladung: ein Konto pro Link, eigene leere Daten', async () => {
  const { token, days } = (await admin('POST', '/api/invites', { note: 'Freundin' })).data;
  assert.equal(days, 7);
  assert.ok(!fs.readFileSync(path.join(srv.dataDir, 'pegel.json'), 'utf8').includes(token), 'Link nie im Klartext gespeichert');
  friend = apiClient(srv.base);
  assert.deepEqual((await friend('GET', '/api/invite/' + token)).data, { kind: 'new', name: '' });
  assert.equal((await friend('POST', '/api/invite/' + token, { name: 'admin', password: PASSWORD })).status, 409, 'Name vergeben');
  // zwei gleichzeitig: nur ein Konto entsteht
  const other = apiClient(srv.base);
  const rs = await Promise.all([friend('POST', '/api/invite/' + token, { name: 'Freundin', password: PASSWORD }), other('POST', '/api/invite/' + token, { name: 'Fremde', password: PASSWORD })]);
  assert.deepEqual(rs.map((r) => r.status).sort(), [200, 404]);
  if (rs[0].status !== 200) friend = other;
  assert.equal((await apiClient(srv.base)('GET', '/api/invite/' + token)).status, 404);
  const d = await data(friend);
  assert.deepEqual([d.budgets, d.expenses, d.me.admin], [[], [], false]);
});

test('Fremde Budgets und Ausgaben: weder sehen noch ändern', async () => {
  assert.equal((await friend('PUT', `/api/budgets/${budget.id}`, { name: 'Gekapert', limit: 1 })).status, 404);
  assert.equal((await friend('DELETE', `/api/budgets/${budget.id}`)).status, 404);
  assert.equal((await friend('POST', '/api/expenses', exp(9))).status, 400);
  assert.equal((await friend('PUT', '/api/expenses/ausgabe-1', exp(1))).status, 404);
  assert.equal((await friend('DELETE', '/api/expenses/ausgabe-1')).status, 404);
  for (const [m, u] of [['GET', '/api/users'], ['POST', '/api/invites'], ['GET', '/api/update'], ['POST', '/api/update']]) assert.equal((await friend(m, u, m === 'GET' ? undefined : {})).status, 403, u);
  // Umgekehrt sieht auch der Admin nichts Fremdes
  const own = (await friend('POST', '/api/budgets', { name: 'Privatsache', limit: 5000 })).data;
  await friend('POST', '/api/expenses', { id: 'freundin-1', budget: own.id, amount: 4200, date: day });
  assert.equal((await admin('DELETE', '/api/expenses/freundin-1')).status, 404);
  const seen = JSON.stringify([await data(admin), (await admin('GET', '/api/users')).data]);
  assert.ok(!seen.includes('Privatsache') && !seen.includes('freundin-1') && !seen.includes('4200') && !/hash|salt/.test(seen));
});

test('Passwort ändern meldet andere Geräte ab; Passwort-Link; Notfall-Link nur lokal', async () => {
  const second = apiClient(srv.base);
  assert.equal((await second('POST', '/api/login', { name: ' ADMIN ', password: PASSWORD })).status, 200);
  assert.equal((await admin('PUT', '/api/me/password', { old: 'falsch', password: PASSWORD + '4' })).status, 400);
  assert.equal((await admin('PUT', '/api/me/password', { old: PASSWORD, password: PASSWORD + '4' })).status, 200);
  assert.equal((await second('GET', '/api/data')).status, 401);
  assert.equal((await admin('GET', '/api/data')).status, 200);

  const f = (await data(friend)).me;
  const { token } = (await admin('POST', '/api/invites', { userId: f.id })).data;
  assert.equal((await admin('POST', '/api/invites', { userId: 'weg' })).status, 404);
  const fresh = apiClient(srv.base);
  assert.equal((await fresh('POST', '/api/invite/' + token, { password: PASSWORD + '5' })).status, 200);
  assert.equal((await friend('GET', '/api/data')).status, 401, 'überall abgemeldet');
  friend = fresh;
  assert.equal((await data(friend)).budgets.length, 1, 'Budgets bleiben');

  assert.equal((await admin('POST', '/api/local/reset-admin', undefined, { 'CF-Connecting-IP': '203.0.113.5' })).status, 403);
  assert.match((await admin('POST', '/api/local/reset-admin')).data.path, /^\/#einladung\/[\w-]{32}$/);
  const inv = (await admin('GET', '/api/users')).data.invites;
  assert.equal(inv.length, 1);
  assert.equal((await admin('DELETE', '/api/invites/' + inv[0].id)).status, 200);
});

test('Konten verwalten: letzter Admin bleibt, Löschen entfernt alles', async () => {
  const [a, f] = [(await data(admin)).me, (await data(friend)).me];
  assert.equal((await admin('PUT', `/api/users/${a.id}`, { admin: false })).status, 400);
  assert.equal((await admin('DELETE', `/api/users/${a.id}`)).status, 400);
  assert.equal((await admin('PUT', `/api/users/${f.id}`, {})).status, 400);
  assert.equal((await admin('PUT', `/api/users/${f.id}`, { admin: true })).status, 200);
  assert.equal((await friend('GET', '/api/users')).status, 200);
  assert.equal((await admin('DELETE', `/api/users/${f.id}`)).status, 200);
  assert.equal((await friend('GET', '/api/data')).status, 401);
  assert.ok(!fs.readFileSync(path.join(srv.dataDir, 'pegel.json'), 'utf8').includes('Privatsache'));
});

test('Bremse: auch gleichzeitige Versuche kommen nicht vorbei, andere Adressen bleiben frei', async () => {
  const from = (ip) => ({ 'CF-Connecting-IP': ip });
  const anon = apiClient(srv.base);
  const rs = await Promise.all(Array.from({ length: 20 }, (_, i) => anon('POST', '/api/login', { name: 'Admin', password: 'falsch-' + i }, from('203.0.113.9'))));
  assert.equal(rs.filter((r) => r.status === 401).length, 8);
  assert.equal(rs.filter((r) => r.status === 429).length, 12);
  const ok = await apiClient(srv.base)('POST', '/api/login', { name: 'Admin', password: PASSWORD + '4' }, { ...from('203.0.113.10'), 'X-Forwarded-Proto': 'https' });
  assert.equal(ok.status, 200);
  assert.match(ok.headers.get('set-cookie'), /HttpOnly; SameSite=Strict; .*Secure/);
  assert.ok(ok.headers.get('strict-transport-security'));
});

test('Statische Dateien: Kopfzeilen, kein Ausbruch aus dem Ordner', async () => {
  const r = await fetch(srv.base + '/');
  assert.match(r.headers.get('content-security-policy'), /default-src 'none'.*frame-ancestors 'none'/);
  assert.doesNotMatch(r.headers.get('content-security-policy'), /unsafe/);
  assert.equal(r.headers.get('x-robots-tag'), 'noindex, nofollow');
  assert.equal((await fetch(srv.base + '/', { headers: { 'If-None-Match': r.headers.get('etag') } })).status, 304);
  assert.match(await (await fetch(srv.base + '/sw.js')).text(), /pegel-shell-\d+\.\d+\.\d+/);
  const raw = (p, method = 'GET') => new Promise((res) => http.request({ port: srv.port, path: p, method }, (x) => { let b = ''; x.on('data', (c) => (b += c)); x.on('end', () => res([x.statusCode, b])); }).end());
  for (const p of ['/..%2fpackage.json', '/../package.json', '/%2e%2e/data/pegel.json', '/..%2f..%2fdata%2fpegel.json', '/x%00.js', '/%zz.js']) {
    const [status, body] = await raw(p);
    assert.ok([400, 403, 404].includes(status), `${p} → ${status}`);
    assert.ok(!body.includes('"scripts"') && !body.includes('"hash"'));
  }
  assert.equal((await raw('/', 'POST'))[0], 405);
});

test('Abmelden beendet die Sitzung', async () => {
  const c = (await admin('POST', '/api/logout')).headers.get('set-cookie');
  assert.match(c, /Max-Age=0/);
  assert.equal((await admin('GET', '/api/data')).status, 401);
});
