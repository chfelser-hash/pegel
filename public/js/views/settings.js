// Einstellungen: Konto, Budgets ordnen, Konten und Einladungen (Admin), Über Pegel / Aktualisieren.
import { h, fill, confirmDialog, modal, toast } from '../ui.js';
import { state, api, act, logout, render } from '../app.js';
import { budgetDialog } from './budget-dialog.js';
import { chf, limitFor, monthOf, localDate } from '../pegel.js';

const fmtVersionDate = (iso) => (iso ? `${Number(iso.slice(8, 10))}.${Number(iso.slice(5, 7))}.${iso.slice(0, 4)}` : '');
const block = (id, title, ...content) => h('section', { class: 'block', id: 'set-' + id }, h('h2', null, title), h('div', { class: 'panel' }, ...content));

export function renderSettings(root) {
  const d = state.data;
  fill(root, h('h1', { class: 'page-title' }, 'Einstellungen'), install(), budgets(d), account(d), d.me.admin ? users() : null, about(d));
}

function install() {
  if (!state.installPrompt) return null;
  return block('install', 'Auf dem Handy',
    h('p', null, 'Pegel lässt sich wie eine normale App auf den Startbildschirm legen.'),
    h('button', { class: 'btn primary', onclick: async () => { const p = state.installPrompt; state.installPrompt = null; await p.prompt(); render(); } }, 'Als App installieren'));
}

// ---------- Budgets ----------
function budgets(d) {
  const m = monthOf(localDate());
  const open = d.budgets.filter((b) => !b.archived), ended = d.budgets.filter((b) => b.archived);
  const move = (i, n) => {
    const ids = open.map((b) => b.id);
    [ids[i], ids[i + n]] = [ids[i + n], ids[i]];
    act('PUT', '/api/budgets/order', { ids: [...ids, ...ended.map((b) => b.id)] });
  };
  return block('budgets', 'Budgets',
    open.length ? h('ul', { class: 'rows' }, open.map((b, i) => h('li', null,
      h('span', { class: 'icon', 'aria-hidden': 'true' }, b.icon),
      h('span', { class: 'grow' }, b.name, h('span', { class: 'muted small' }, `${chf(limitFor(b, m))} pro Monat`)),
      h('button', { class: 'icon-btn', 'aria-label': `${b.name} nach oben`, disabled: i === 0, onclick: () => move(i, -1) }, '↑'),
      h('button', { class: 'icon-btn', 'aria-label': `${b.name} nach unten`, disabled: i === open.length - 1, onclick: () => move(i, 1) }, '↓'),
      h('button', { class: 'btn small', onclick: () => budgetDialog(b) }, 'Ändern')))) : h('p', { class: 'muted' }, 'Noch keine Budgets.'),
    h('button', { class: 'btn small', onclick: () => budgetDialog() }, '+ Budget'),
    ended.length ? h('div', null, h('h3', { class: 'sub' }, 'Beendet'), h('ul', { class: 'rows' }, ended.map((b) => h('li', null,
      h('span', { class: 'icon', 'aria-hidden': 'true' }, b.icon), h('span', { class: 'grow' }, b.name),
      h('button', { class: 'btn small', onclick: () => act('PUT', `/api/budgets/${b.id}`, { archived: false }, { done: `«${b.name}» läuft wieder` }) }, 'Wieder aufnehmen'))))) : null);
}

// ---------- Konto ----------
function account(d) {
  return block('konto', 'Konto',
    h('p', null, 'Angemeldet als ', h('strong', null, d.me.name), d.me.admin ? ' (Admin)' : ''),
    h('p', { class: 'hint' }, 'Deine Budgets und Ausgaben siehst in Pegel nur du.'),
    h('div', { class: 'row gap wrap' },
      h('button', { class: 'btn small', onclick: changePassword }, 'Passwort ändern'),
      h('button', { class: 'btn small', onclick: logout }, 'Abmelden')));
}

function changePassword() {
  const old = h('input', { type: 'password', name: 'old', autocomplete: 'current-password', required: true });
  const pw = h('input', { type: 'password', name: 'pw', autocomplete: 'new-password', minlength: 10, required: true });
  const pw2 = h('input', { type: 'password', name: 'pw2', autocomplete: 'new-password', minlength: 10, required: true });
  const err = h('p', { class: 'form-error', hidden: true });
  const lab = (t, el) => h('label', { class: 'field' }, h('span', { class: 'field-label' }, t), el);
  modal('Passwort ändern', h('div', null, lab('Bisheriges Passwort', old), lab('Neues Passwort (mind. 10 Zeichen)', pw), lab('Neues Passwort wiederholen', pw2), err), [
    { label: 'Abbrechen', value: null },
    { label: 'Ändern', primary: true, onClick: async () => {
      err.hidden = true;
      if (pw.value !== pw2.value) { err.textContent = 'Die beiden Passwörter sind nicht gleich.'; err.hidden = false; return false; }
      try { await api('PUT', '/api/me/password', { old: old.value, password: pw.value }); } catch (e) { err.textContent = e.message; err.hidden = false; return false; }
      toast('Passwort geändert – andere Geräte sind abgemeldet');
      return true;
    } },
  ]);
}

// ---------- Konten und Einladungen (Admin) ----------
const fmtDate = (ms) => (ms ? new Date(ms).toLocaleDateString('de-CH', { day: 'numeric', month: 'numeric', year: 'numeric' }) : '–');

function showLink(title, token, text) {
  const url = `${location.origin}/#einladung/${token}`;
  const input = h('input', { value: url, readonly: true, 'aria-label': 'Link', onfocus: (e) => e.target.select() });
  modal(title, h('div', { 'data-noautofocus': '' },
    h('p', null, text, ' Der Link wird nur jetzt angezeigt.'), input,
    h('div', { class: 'row gap wrap link-actions' },
      h('button', { type: 'button', class: 'btn small', onclick: async () => {
        try { await navigator.clipboard.writeText(url); toast('Link kopiert'); } catch { input.focus(); input.select(); toast('Bitte Link markieren und kopieren'); }
      } }, 'Kopieren'),
      navigator.share ? h('button', { type: 'button', class: 'btn small', onclick: () => navigator.share({ title: 'Pegel', text: 'Einladung zu Pegel', url }).catch(() => {}) }, 'Teilen') : null)));
}

function users() {
  const box = h('div', null, h('p', { class: 'muted small' }, 'Lädt …'));
  const create = async (body, title, text) => {
    try { const x = await api('POST', '/api/invites', body); showLink(title, x.token, text(x.days)); load(); return true; } catch (e) { toast(e.message, { error: true }); return false; }
  };
  const load = async () => {
    let r;
    try { r = await api('GET', '/api/users'); } catch (e) { fill(box, h('p', { class: 'form-error' }, e.message)); return; }
    fill(box,
      h('ul', { class: 'rows users' }, r.users.map((u) => h('li', null,
        h('div', { class: 'grow' }, h('strong', null, u.name), u.admin ? ' (Admin)' : '', u.id === state.data?.me.id ? h('span', { class: 'muted' }, ' – du') : null,
          h('div', { class: 'small muted' }, `seit ${fmtDate(u.createdAt)}, zuletzt ${fmtDate(u.lastSeen)}`)),
        h('div', { class: 'row gap wrap' },
          h('button', { class: 'btn small', onclick: () => create({ userId: u.id }, 'Passwort-Link', (n) => `Mit diesem Link setzt ${u.name} ein neues Passwort (${n} Tage gültig). Die Budgets bleiben erhalten.`) }, 'Passwort-Link'),
          h('button', { class: 'btn small', onclick: async () => { if (await act('PUT', `/api/users/${u.id}`, { admin: !u.admin }, { done: u.admin ? 'Kein Admin mehr' : 'Ist jetzt Admin' })) load(); } }, u.admin ? 'Admin entziehen' : 'Zum Admin'),
          u.id === state.data?.me.id ? null : h('button', { class: 'btn small danger', onclick: async () => {
            if (await confirmDialog('Konto löschen', `Konto «${u.name}» mit allen Budgets und Ausgaben löschen? Das lässt sich nicht rückgängig machen.`, 'Löschen', true) && await act('DELETE', `/api/users/${u.id}`, undefined, { done: 'Gelöscht' })) load();
          } }, 'Löschen'))))),
      r.invites.length ? h('div', null, h('h3', { class: 'sub' }, 'Offene Links'), h('ul', { class: 'rows' }, r.invites.map((i) => h('li', null,
        h('div', { class: 'grow' }, i.name ? `Neues Passwort für ${i.name}` : `Einladung${i.note ? ' für ' + i.note : ''}`, h('div', { class: 'small muted' }, `gültig bis ${fmtDate(i.expires)}`)),
        h('button', { class: 'btn small', onclick: async () => { if (await act('DELETE', `/api/invites/${i.id}`, undefined, { done: 'Link gelöscht' })) load(); } }, 'Löschen'))))) : null);
  };
  load();
  const note = h('input', { placeholder: 'Für wen? (freiwillig)', maxlength: 40, 'aria-label': 'Für wen ist die Einladung?' });
  return block('konten', 'Konten und Einladungen',
    h('p', { class: 'hint' }, 'Neue Konten gibt es nur per Einladungslink. Wer ihn öffnet, wählt Namen und Passwort und bekommt eigene, leere Budgets.'),
    h('div', { class: 'row gap wrap invite-row' }, note,
      h('button', { class: 'btn primary small', onclick: async () => { if (await create({ note: note.value }, 'Einladung', (n) => `Gib diesen Link weiter (${n} Tage gültig, einmal verwendbar).`)) note.value = ''; } }, 'Einladungslink erstellen')),
    box);
}

// ---------- Über Pegel / Aktualisieren ----------
function about(d) {
  const box = h('div', { class: 'update-box' });
  const btn = h('button', { class: 'btn small', onclick: () => checkUpdates(box, btn) }, 'Nach Updates suchen');
  return block('about', 'Über Pegel',
    h('p', null, h('strong', null, `Version ${d.version}`), d.versionDate ? h('span', { class: 'muted' }, ` vom ${fmtVersionDate(d.versionDate)}`) : null),
    d.me.admin ? btn : null, d.me.admin ? box : null);
}

async function checkUpdates(box, btn) {
  btn.disabled = true;
  box.replaceChildren(h('p', { class: 'muted small' }, 'Frage GitHub nach neuen Versionen …'));
  let r;
  try { r = await api('GET', '/api/update'); } catch (ex) { btn.disabled = false; return box.replaceChildren(h('p', { class: 'form-error' }, ex.message)); }
  btn.disabled = false;
  if (!r.enabled) return box.replaceChildren(h('p', { class: 'muted small' }, r.reason));
  const parts = [];
  if (r.dirty?.length) parts.push(h('p', { class: 'warn small' }, `Achtung: ${r.dirty.length} Programmdatei(en) wurden auf der NAS von Hand geändert – eine Aktualisierung überschreibt sie.`));
  if (r.newer.length) {
    const target = r.newer[0];
    parts.push(
      h('p', null, h('strong', null, `Version ${target} verfügbar`)),
      r.changelog.length ? h('div', { class: 'changelog' }, r.changelog.map((x) => h('div', null, h('strong', null, x.version), h('span', { class: 'muted small' }, ' vom ' + fmtVersionDate(x.date)), h('ul', null, x.changes.map((y) => h('li', null, y)))))) : null,
      h('button', { class: 'btn primary', onclick: () => applyUpdate(box, target, false) }, `Jetzt auf ${target} aktualisieren`));
  } else parts.push(h('p', { class: 'pos small' }, `Pegel ist aktuell (${r.current}).`));
  const others = r.versions.filter((x) => x !== r.current && !r.newer.includes(x));
  if (others.length) {
    const sel = h('select', null, others.map((x) => h('option', { value: x }, x)));
    parts.push(h('details', { class: 'help' }, h('summary', null, 'Zu einer früheren Version zurück'),
      h('div', { class: 'row gap' }, sel, h('button', { class: 'btn small', onclick: () => applyUpdate(box, sel.value, true) }, 'Wechseln'))));
  }
  box.replaceChildren(...parts.filter(Boolean));
}

async function applyUpdate(box, target, back) {
  if (!(await confirmDialog(back ? 'Frühere Version' : 'Aktualisieren', `Pegel auf Version ${target} umstellen? Die Daten werden vorher gesichert. Pegel startet danach neu (ein paar Sekunden).`, back ? 'Wechseln' : 'Aktualisieren', back))) return;
  box.replaceChildren(h('p', null, `Stelle auf ${target} um …`));
  let r;
  try { r = await api('POST', '/api/update', { version: target }); } catch (ex) { return box.replaceChildren(h('p', { class: 'form-error' }, ex.message)); }
  if (!r?.restart) return box.replaceChildren(h('p', { class: 'warn' }, `Version ${target} ist eingespielt. Bitte Pegel jetzt neu starten.`));
  box.replaceChildren(h('p', null, 'Pegel startet neu …'));
  for (let i = 0; i < 60; i++) {
    await new Promise((res) => setTimeout(res, 2000));
    try {
      const st = await (await fetch('/api/status', { cache: 'no-store' })).json();
      if (st.version === target) { location.reload(); return; }
    } catch { /* startet noch */ }
  }
  box.replaceChildren(h('p', { class: 'warn' }, 'Pegel antwortet noch nicht mit der neuen Version. Seite in einer Minute neu laden.'));
}
