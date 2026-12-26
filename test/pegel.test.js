// Schnelle Tests: Rechnen, Formatieren, Datenspeicher, Anmeldung – nur erfundene Werte
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as P from '../public/js/pegel.js';
import { Store, migrate, isDate, isMonth } from '../server/store.js';
import { hashPassword, checkPassword, cleanPassword, cleanName, createLimiter, sessionCookie, readCookie, sameCode, setupCode } from '../server/auth.js';
import { parseChangelog, cmpVersion } from '../server/update.js';

test('Beträge: anzeigen und einlesen', () => {
  assert.equal(P.chf(20000), '200.–');
  assert.equal(P.chf(123450), '1’234.50');
  assert.equal(P.chf(-505), '−5.05');
  assert.equal(P.chf(123456789), '1’234’567.89');
  assert.equal(P.chf(0), '0.–');
  for (const [t, r] of [['200', 20000], ['1’200.50', 120050], ["1'200", 120000], ['12,5', 1250], ['200.–', 20000], ['CHF 9.95', 995], ['0.05', 5], ['12.', 1200]]) assert.equal(P.parseAmount(t), r, t);
  for (const t of ['', 'abc', '-5', '1.234', '1.2.3', null]) assert.equal(P.parseAmount(t), null, String(t));
});

test('Ziffernblock', () => {
  const type = (s) => [...s].reduce((t, k) => P.pressKey(t, k === '<' ? 'del' : k), '');
  assert.equal(type('12.50'), '12.50');
  assert.equal(type('12.509'), '12.50', 'nur zwei Rappenstellen');
  assert.equal(type('.5'), '0.5');
  assert.equal(type('007'), '7');
  assert.equal(type('1.2.'), '1.2');
  assert.equal(type('12<<'), '');
  assert.equal(type('12345678'), '123456');
});

test('Monate und Tage', () => {
  assert.equal(P.addMonths('2026-12', 1), '2027-01');
  assert.equal(P.addMonths('2026-01', -1), '2025-12');
  assert.equal(P.addMonths('2026-03', -15), '2024-12');
  assert.deepEqual(['2026-02', '2028-02', '2026-03', '2026-10', '2026-12'].map(P.daysIn), [28, 29, 31, 31, 31]);
  assert.equal(P.fmtDay('2026-12-26', '2026-12-26'), 'Heute');
  assert.equal(P.fmtDay('2026-12-31', '2027-01-01'), 'Gestern');
  assert.equal(P.fmtDay('2026-12-20', '2026-12-26'), 'Sonntag, 20. Dezember');
  assert.equal(P.fmtDay('2025-12-20', '2026-12-26'), 'Samstag, 20. Dezember 2025');
  assert.deepEqual(P.monthProgress('2026-12', '2026-12-31'), { share: 1, daysLeft: 1 });
  assert.deepEqual(P.monthProgress('2026-11', '2026-12-31'), { share: null, daysLeft: 0 });
});

const data = {
  me: { id: 'u1' },
  budgets: [
    { id: 'a', name: 'Kosmetik', limits: [{ from: '2026-10', amount: 20000 }, { from: '2026-12', amount: 15000 }], archived: null },
    { id: 'b', name: 'Kleider', limits: [{ from: '2026-10', amount: 10000 }], archived: '2026-12' },
  ],
  expenses: [
    { id: 'e1', budget: 'a', amount: 13000, date: '2026-12-01', at: 1 },
    { id: 'e2', budget: 'a', amount: -1000, date: '2026-12-31', at: 2 },
    { id: 'e3', budget: 'b', amount: 12000, date: '2026-11-30', at: 3 },
  ],
};

test('Stand pro Monat: jeder Monat beginnt frisch, alte Monatsbeträge bleiben', () => {
  const dec = P.monthStand(data, '2026-12');
  assert.deepEqual(dec.rows.map((r) => [r.budget.id, r.limit, r.spent, r.left, r.level]), [['a', 15000, 12000, 3000, 'ok']], 'Kleider ist im Dezember beendet');
  const nov = P.monthStand(data, '2026-11');
  assert.deepEqual(nov.rows.map((r) => [r.budget.id, r.limit, r.left, r.level]), [['a', 20000, 20000, 'ok'], ['b', 10000, -2000, 'over']]);
  assert.deepEqual(nov.total, { limit: 30000, spent: 12000, left: 18000, level: 'ok' });
  assert.deepEqual(P.monthStand(data, '2026-09').rows, [], 'vor dem Anlegen');
  assert.equal(P.levelOf(8500, 10000), 'high');
  assert.equal(P.levelOf(10000, 10000), 'high');
  assert.equal(P.levelOf(10001, 10000), 'over');
});

test('Nach Tag gruppieren; Ungesendetes nur vom eigenen Konto und nie doppelt', () => {
  assert.deepEqual(P.byDay(data.expenses).map((d) => [d.date, d.sum]), [['2026-12-31', -1000], ['2026-12-01', 13000], ['2026-11-30', 12000]]);
  const q = [
    { uid: 'u1', e: { id: 'neu', budget: 'a', amount: 500, date: '2026-12-02' } },
    { uid: 'u1', e: { id: 'e1', budget: 'a', amount: 13000, date: '2026-12-01' } },
    { uid: 'u2', e: { id: 'fremd', budget: 'a', amount: 1, date: '2026-12-02' } },
    { uid: 'u1', error: 'x', e: { id: 'abgelehnt', budget: 'a', amount: 1, date: '2026-12-02' } },
  ];
  assert.deepEqual(P.withQueue(data, q).expenses.map((e) => e.id), ['e1', 'e2', 'e3', 'neu']);
});

test('Datenspeicher: beschädigte Datei wird nie überschrieben, Ungültiges fällt weg', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pegel-store-'));
  const s = new Store(dir);
  s.mutate((d) => d.users.push({ id: 'u', name: 'T', hash: 'h', salt: 's', budgets: [], expenses: [] }));
  assert.equal(new Store(dir).data.users.length, 1);
  assert.equal(fs.statSync(path.join(dir, 'pegel.json')).mode & 0o077, 0, 'nur für den App-Benutzer lesbar');
  s.mutate(() => {});
  assert.ok(fs.readdirSync(path.join(dir, 'backups')).some((f) => /^pegel-\d{4}-\d\d-\d\d\.json$/.test(f)));
  fs.writeFileSync(path.join(dir, 'pegel.json'), '{"users": [');
  assert.throws(() => new Store(dir), /beschädigt/);
  assert.equal(fs.readFileSync(path.join(dir, 'pegel.json'), 'utf8'), '{"users": [');
  fs.rmSync(dir, { recursive: true });

  const m = migrate({ users: [{ id: 'u', name: 'T', hash: 'h', salt: 's', budgets: [{ id: 'b', name: 'B', limits: [{ from: '2026-12', amount: 100 }] }, { id: 'x', name: 'X', limits: [] }],
    expenses: [{ id: '1', budget: 'b', amount: 5, date: '2026-12-01' }, { id: '2', budget: 'b', amount: 1.5, date: '2026-12-01' }, { id: '3', budget: 'b', amount: 5, date: '2026-02-30' }, { id: '4', budget: 'x', amount: 5, date: '2026-12-01' }] }, { id: 'kaputt' }], sessions: [{ hash: 'a', userId: 'weg', expires: 9e15 }] });
  assert.equal(m.users.length, 1);
  assert.deepEqual(m.users[0].expenses.map((e) => e.id), ['1']);
  assert.equal(m.sessions.length, 0);
  assert.ok(isDate('2028-02-29') && !isDate('2026-02-29') && !isDate('26-1-1') && isMonth('2026-12') && !isMonth('2026-13'));
});

test('Passwörter, Bremse und Cookie', async () => {
  const cred = await hashPassword('ein gutes Passwort');
  assert.equal(await checkPassword('ein gutes Passwort', cred), true);
  assert.equal(await checkPassword('falsch', cred), false);
  assert.equal(await checkPassword('egal', null), false);
  for (const [pw, name] of [['kurz', ''], ['aaaaaaaaaaaa', ''], ['Testname1234', 'Testname'], ['x'.repeat(201), '']]) assert.throws(() => cleanPassword(pw, name), { status: 400 });
  for (const n of ['A', 'x'.repeat(31), '<b>fett']) assert.throws(() => cleanName(n), { status: 400 });
  assert.ok(sameCode('abcd-efgh', 'ABCD-EFGH') && !sameCode('', '') && !sameCode('A', null));
  assert.match(setupCode(), /^[A-Z2-9]{4}-[A-Z2-9]{4}$/);

  const l = createLimiter();
  l.attempt({ a: 2 })(); // erfolgreich: zählt nicht
  l.attempt({ a: 2 }); l.attempt({ a: 2 });
  assert.throws(() => l.attempt({ a: 2 }), { status: 429 });
  l.attempt({ b: 2 });

  const https = sessionCookie({ headers: { 'cf-visitor': '{"scheme":"https"}' } }, 'x');
  assert.match(https, /HttpOnly; SameSite=Strict; .*; Secure$/);
  assert.doesNotMatch(sessionCookie({ headers: {} }, 'x'), /Secure/);
  assert.equal(readCookie({ headers: { cookie: 'a=1; pegel_session=%E0%A4%A' } }, 'pegel_session'), null, 'kaputtes Cookie');
});

test('Changelog und Versionen', () => {
  assert.deepEqual(parseChangelog('# X\n\n## 1.0.1 – 2026-12-27\n- a\n- b\n'), [{ version: '1.0.1', date: '2026-12-27', changes: ['a', 'b'] }]);
  assert.ok(cmpVersion('1.10.0', 'v1.9.9') > 0);
});

test('Service Worker kennt alle Dateien der Oberfläche', () => {
  const root = new URL('../public/', import.meta.url);
  const sw = fs.readFileSync(new URL('sw.js', root), 'utf8');
  for (const f of ['js', 'js/views']) for (const n of fs.readdirSync(new URL(f + '/', root))) if (n.endsWith('.js')) assert.ok(sw.includes(`'/${f}/${n}'`), n);
});
