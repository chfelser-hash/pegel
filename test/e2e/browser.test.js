// Die wichtigsten Wege im Browser (Handy-Grösse): einrichten, Budget anlegen, Ausgabe erfassen, offline, einladen
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { startServer, PASSWORD } from './helpers.js';

const { chromium } = createRequire(import.meta.url)('playwright');
let srv, browser, page;
const errors = [];
const opts = { viewport: { width: 390, height: 844 }, locale: 'de-CH', timezoneId: 'Europe/Zurich', hasTouch: true };
const watch = (p) => { p.on('pageerror', (e) => errors.push(String(e))); p.on('console', (m) => { if (/Content.Security.Policy/i.test(m.text())) errors.push(m.text()); }); return p; };
const shot = async (name) => { if (process.env.SHOTS) { fs.mkdirSync(process.env.SHOTS, { recursive: true }); await page.waitForTimeout(600); await page.screenshot({ path: `${process.env.SHOTS}/${name}.png` }); } };
const type = async (s) => { for (const k of s) await page.click(`.keypad button:text-is("${k}")`); };
const card = (name) => page.locator('.budget', { hasText: name });

before(async () => {
  srv = await startServer();
  browser = await chromium.launch();
  page = watch(await browser.newPage(opts));
});
after(async () => { await browser?.close(); await srv?.stop(); });

test('Einrichten und erstes Budget aus einem Vorschlag', { timeout: 60000 }, async () => {
  await page.goto(srv.base + '/');
  await page.fill('input[name=code]', srv.setupCode().toLowerCase());
  await page.fill('input[name=name]', 'Testperson');
  await page.fill('input[name=password]', PASSWORD);
  await page.fill('input[name=password2]', PASSWORD + 'x');
  await page.click('button:has-text("Einrichten")');
  await page.waitForSelector('.form-error:has-text("nicht gleich")');
  await page.fill('input[name=password2]', PASSWORD);
  await page.click('button:has-text("Einrichten")');
  await page.waitForSelector('text=Wofür willst du ein Budget?');
  assert.equal(await page.locator('#add').isVisible(), false);
  await shot('1-start');
  await page.click('.suggestion:has-text("Kosmetik")');
  await page.click('dialog button:has-text("Speichern")');
  await page.waitForSelector('dialog .form-error:has-text("Betrag")');
  await page.fill('dialog input[inputmode=decimal]', '200');
  await shot('2-budget');
  await page.click('dialog button:has-text("Speichern")');
  await card('Kosmetik').waitFor();
  for (const [icon, name, limit] of [['👕', 'Kleider', '150'], ['🍽️', 'Auswärts essen', '250']]) {
    await page.click('main >> text=+ Budget');
    await page.fill('dialog input[aria-label=Name]', name);
    await page.fill('dialog input[inputmode=decimal]', limit);
    await page.click(`dialog .icon-picks button:text-is("${icon}")`);
    await page.click('dialog button:has-text("Speichern")');
    await card(name).waitFor();
  }
  assert.equal(await page.locator('.hero-amount').textContent(), '600.–');
});

test('Auch weitere Budgets haben Vorschläge, ohne die schon vorhandenen', { timeout: 60000 }, async () => {
  await page.click('main >> text=+ Budget');
  const ideas = (await page.locator('dialog .picks .chip').allTextContents()).join(' ');
  assert.ok(ideas.includes('Geschenke') && !ideas.includes('Kosmetik') && !ideas.includes('Kleider'), ideas);
  await page.click('dialog .picks .chip:has-text("Geschenke")');
  assert.equal(await page.inputValue('dialog input[aria-label=Name]'), 'Geschenke');
  assert.equal(await page.locator('dialog .icon-picks button.on').textContent(), '🎁');
  assert.equal(await page.evaluate(() => document.activeElement.getAttribute('aria-label')), 'Höchstens pro Monat');
  await page.fill('dialog input[inputmode=decimal]', '50');
  await shot('10-weiteres-budget');
  await page.click('dialog button:has-text("Speichern")');
  await card('Geschenke').waitFor();
  // wieder weg, damit die folgenden Beträge stimmen
  await card('Geschenke').locator('.budget-main').click();
  await page.click('main button:has-text("Ändern")');
  await page.click('dialog button:has-text("Löschen …")');
  await page.waitForFunction(() => document.querySelector('.hero-amount')?.textContent === '600.–');
});

test('Ausgabe vom Budget aus: drei Handgriffe, Stand passt sich an, Rückgängig', { timeout: 60000 }, async () => {
  await card('Kosmetik').locator('.quick').click();
  assert.equal(await page.locator('.save').isDisabled(), true);
  await type('42.50');
  await shot('3-erfassen');
  await page.click('.save:has-text("42.50 bei Kosmetik speichern")');
  await page.waitForSelector('.toast.show:has-text("Kosmetik: noch 157.50")');
  assert.equal(await card('Kosmetik').locator('.budget-left').textContent(), 'noch 157.50');
  assert.equal(await card('Kosmetik').locator('.bar').getAttribute('aria-valuenow'), '21');
  await page.click('.toast button:has-text("Rückgängig")');
  await page.waitForFunction(() => document.querySelector('.hero-amount')?.textContent === '600.–');
});

test('Über den grossen Knopf, mit Notiz; über dem Budget steht es rot und in Worten', { timeout: 60000 }, async () => {
  for (const [name, sum, note] of [['Kosmetik', '86.4', ''], ['Kleider', '179', 'Winterjacke'], ['Auswärts essen', '218', 'Znacht']]) {
    await page.click('#add');
    await type(sum);
    assert.equal(await page.locator('.save').textContent(), 'Budget antippen');
    await page.click(`.picks .chip:has-text("${name}")`);
    if (note) await page.fill('.note', note);
    await page.click('.save');
    await page.waitForSelector(`.toast.show:has-text("${name}")`);
  }
  assert.equal(await card('Kleider').locator('.budget-left').textContent(), '29.– zu viel');
  assert.match(await card('Kleider').getAttribute('class'), /over/);
  assert.match(await card('Auswärts').getAttribute('class'), /high/);
  assert.equal(await page.locator('.hero-amount').textContent(), '116.60');
  await page.waitForTimeout(6500);
  await shot('4-uebersicht');
});

test('Ausgabe ändern und löschen im Verlauf; am PC per Tastatur', { timeout: 60000 }, async () => {
  await page.click('.tab:has-text("Ausgaben")');
  await page.click('.expense:has-text("Winterjacke")');
  await page.keyboard.press('Backspace');
  await page.keyboard.press('0');
  await page.keyboard.press('Enter');
  await page.waitForSelector('.expense:has-text("170.–")');
  await shot('5-verlauf');
  await page.click('.expense:has-text("Znacht")');
  await page.click('dialog button:has-text("Löschen")');
  await page.waitForFunction(() => document.querySelectorAll('.expense').length === 2);
  await page.click('.tab:has-text("Budgets")');
  await card('Kleider').locator('.budget-main').click();
  await page.waitForSelector('h1:has-text("Kleider")');
  await shot('6-detail');
});

test('Ohne Empfang: erfassen, neu laden, wird nachgesendet und zählt einmal', { timeout: 60000 }, async () => {
  await page.click('.tab:has-text("Budgets")');
  await page.route('**/api/**', (r) => r.abort());
  await card('Kosmetik').locator('.quick').click();
  await type('10');
  await page.click('.save');
  await page.waitForSelector('.notice:has-text("Eine Ausgabe wartet")');
  assert.equal(await card('Kosmetik').locator('.budget-left').textContent(), 'noch 103.60');
  await page.reload();
  await page.waitForSelector('.notice:has-text("Eine Ausgabe wartet")');
  assert.equal(await card('Kosmetik').locator('.budget-left').textContent(), 'noch 103.60');
  await page.unroute('**/api/**');
  await page.waitForFunction(() => !document.querySelector('.notice') && !localStorage.getItem('pegel-queue'), null, { timeout: 15000 });
  assert.equal(await card('Kosmetik').locator('.budget-left').textContent(), 'noch 103.60');
  assert.equal(srv.mod.store.data.users[0].expenses.filter((e) => e.amount === 1000).length, 1);
});

test('Vom Server abgelehnt: wird gemeldet, nicht verschluckt', { timeout: 60000 }, async () => {
  await card('Kleider').locator('.quick').click();
  await type('5');
  srv.mod.store.data.users[0].budgets.find((b) => b.name === 'Kleider').archived = '2020-01';
  await page.click('.save');
  await page.waitForSelector('.notice.bad:has-text("ist beendet")');
  srv.mod.store.data.users[0].budgets.find((b) => b.name === 'Kleider').archived = null;
  await page.click('.notice.bad button');
  await page.waitForFunction(() => !document.querySelector('.notice'));
});

test('Schnellzugriff vom App-Symbol öffnet die Eingabe', { timeout: 60000 }, async () => {
  await page.goto('about:blank');
  await page.goto(srv.base + '/#neu');
  await page.waitForSelector('dialog.entry[open]');
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => !document.querySelector('dialog'));
});

test('Einladen: zweite Person sieht nur ihre eigenen, leeren Budgets', { timeout: 60000 }, async () => {
  await page.click('.tab:has-text("Einstellungen")');
  await shot('7-einstellungen');
  await page.click('button:has-text("Einladungslink erstellen")');
  const url = await page.inputValue('dialog input');
  await page.click('dialog footer button');
  const ctx = await browser.newContext(opts);
  const p2 = watch(await ctx.newPage());
  await p2.goto(url);
  await p2.fill('input[name=name]', 'Zweite');
  await p2.fill('input[name=password]', PASSWORD);
  await p2.fill('input[name=password2]', PASSWORD);
  await p2.click('button:has-text("Konto anlegen")');
  await p2.waitForSelector('text=Wofür willst du ein Budget?');
  await p2.click('.tab:has-text("Einstellungen")');
  assert.equal(await p2.locator('#set-konten').count(), 0);
  await ctx.close();
});

test('Budget beenden; abmelden räumt das Gerät auf', { timeout: 60000 }, async () => {
  await page.locator('#set-budgets li', { hasText: 'Kleider' }).locator('text=Ändern').click();
  await page.click('dialog button:has-text("Löschen …")');
  await page.click('dialog button:has-text("Beenden")');
  await page.waitForFunction(() => location.hash === '#budgets');
  await page.click('.tab:has-text("Einstellungen")');
  await page.waitForSelector('button:has-text("Wieder aufnehmen")');
  await page.click('button:has-text("Abmelden")');
  await page.click('dialog button:has-text("Abmelden")');
  await page.waitForSelector('h1:has-text("Anmelden")');
  assert.equal(await page.evaluate(() => localStorage.length), 0);
  await shot('8-anmelden');
  await page.fill('input[name=name]', 'Testperson');
  await page.fill('input[name=password]', PASSWORD);
  await page.click('main button:has-text("Anmelden")');
  await page.waitForSelector('.tabbar .tab');
});

test('Nichts ragt seitlich hinaus (360 px), keine Skriptfehler', { timeout: 60000 }, async () => {
  await page.setViewportSize({ width: 360, height: 640 });
  for (const r of ['budgets', 'verlauf', 'einstellungen']) {
    await page.goto(srv.base + '/#' + r);
    await page.waitForTimeout(150);
    // auch mit deutlich breiterer Schrift (je nach Handy und eingestellter Schriftgrösse)
    for (const wide of ['0', '.09em']) {
      const out = await page.evaluate((w) => {
        document.body.style.letterSpacing = w;
        return document.documentElement.scrollWidth <= innerWidth ? [] : [...document.querySelectorAll('body *')].filter((e) => e.getBoundingClientRect().right > innerWidth + 1).map((e) => e.className || e.tagName).slice(0, 8);
      }, wide);
      assert.deepEqual(out, [], `${r} (${wide})`);
    }
    await page.evaluate(() => { document.body.style.letterSpacing = ''; });
  }
  await page.goto(srv.base + '/#budgets');
  await page.click('#add');
  const box = await page.locator('.save').boundingBox();
  assert.ok(box.y + box.height <= 640, 'Speichern ist auch auf kleinen Handys sichtbar');
  await shot('9-klein');
  assert.deepEqual(errors, []);
});
