// Pegel – Oberfläche: Zustand, Server-Abgleich, Navigation.
// Neue Ausgaben landen zuerst auf dem Gerät und werden dann gesendet – Erfassen klappt auch ohne Empfang.
import { h, toast, fill, confirmDialog } from './ui.js';
import { localDate, monthOf, withQueue } from './pegel.js';
import { renderOverview } from './views/overview.js';
import { renderBudget } from './views/budget.js';
import { renderHistory } from './views/history.js';
import { renderSettings } from './views/settings.js';
import { openEntry } from './views/entry.js';
import { renderSetup, renderLogin, renderInvite } from './views/auth.js';

const ROUTES = {
  budgets: { label: 'Budgets', icon: '◧', render: renderOverview, add: true },
  verlauf: { label: 'Ausgaben', icon: '☰', render: renderHistory, add: true },
  einstellungen: { label: 'Einstellungen', icon: '⚙', render: renderSettings },
  budget: { render: renderBudget, hidden: true, add: true },
};

// ---------- Gerätespeicher ----------
const keep = {
  get(k) { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch { return null; } },
  set(k, v) { try { if (v === null) localStorage.removeItem(k); else localStorage.setItem(k, JSON.stringify(v)); return true; } catch { return false; } },
};
const loadQueue = () => { const q = keep.get('pegel-queue'); return Array.isArray(q) ? q : []; };

export const state = { data: null, status: null, online: true, dirty: false, month: null, queue: loadQueue(), installPrompt: null };

export const today = () => localDate();
export const month = () => state.month || monthOf(today());
export function setMonth(m) { state.month = m === monthOf(today()) ? null : m; render(); }
/** Daten inklusive noch nicht gesendeter Ausgaben */
export const view = () => withQueue(state.data, state.queue);
export const route = () => location.hash.slice(1).split('/')[0] || 'budgets';
export const routeArg = () => { try { return decodeURIComponent(location.hash.slice(1).split('/')[1] || ''); } catch { return ''; } };

function setData(d) { state.data = d; keep.set('pegel-cache', d); }
function setQueue(q) { state.queue = q; return keep.set('pegel-queue', q.length ? q : null); }
export const myQueue = () => state.queue.filter((q) => q.uid === state.data?.me.id);

// ---------- Server ----------
let writes = 0; // zählt Änderungen, damit eine ältere Antwort keinen neueren Stand überschreibt
const rawFetch = (method, url, body) => fetch(url, {
  method,
  headers: method === 'GET' ? {} : { 'Content-Type': 'application/json', 'X-Pegel': '1' },
  body: body === undefined ? undefined : JSON.stringify(body),
  cache: 'no-store',
  signal: AbortSignal.timeout(20000),
});

export async function api(method, url, body) {
  let res, data;
  try {
    res = await rawFetch(method, url, body);
    // Keine JSON-Antwort heisst: Cloudflare oder der Proxy hat geantwortet, nicht Pegel
    if (!res.headers.get('content-type')?.includes('json')) throw new Error();
    data = await res.json();
  } catch {
    setOnline(false);
    throw new Error('Keine Verbindung zu Pegel');
  }
  setOnline(true);
  if (method !== 'GET') writes++;
  if (res.ok) return data;
  if (res.status === 401 && !/^\/api\/login/.test(url)) signedOut();
  throw Object.assign(new Error(data?.error || 'Fehler ' + res.status), { status: res.status });
}

/** API-Aufruf mit Fehlermeldung als Toast; lädt danach die Daten neu */
export async function act(method, url, body, opts = {}) {
  try {
    const r = await api(method, url, body);
    await refresh(true);
    if (opts.done) toast(opts.done);
    return r;
  } catch (e) {
    toast(e.message, { error: true });
    return null;
  }
}

function setOnline(v) {
  state.online = v;
  document.body.classList.toggle('offline', !v);
}

export async function refresh(force = false) {
  if (!state.status?.me) return;
  const before = writes;
  let r;
  try { r = await api('GET', '/api/data' + (!force && state.data ? '?rev=' + encodeURIComponent(state.data.rev) : '')); } catch { return; }
  if (before !== writes) return refresh(true);
  if (r.same || !state.status?.me) return;
  setData(r);
  render();
}

// ---------- Ausgaben erfassen ----------
const newId = () => [...crypto.getRandomValues(new Uint8Array(12))].map((b) => b.toString(16).padStart(2, '0')).join('');

/** Neue Ausgabe: sofort anzeigen, im Hintergrund senden. Liefert die Kennung (für «Rückgängig»). */
export function addExpense(e) {
  const item = { uid: state.data.me.id, e: { id: newId(), ...e, at: Date.now() } };
  setQueue([...state.queue, item]);
  render();
  flush();
  return item.e.id;
}

let flushing = null;
export function flush() {
  if (!myQueue().some((q) => !q.error)) return Promise.resolve();
  flushing ??= (async () => {
    try {
      for (;;) {
        const item = myQueue().find((q) => !q.error);
        if (!item) break;
        try {
          const saved = await api('POST', '/api/expenses', item.e);
          if (!state.data) break;
          if (!state.data.expenses.some((x) => x.id === saved.id)) setData({ ...state.data, expenses: [...state.data.expenses, saved] });
          setQueue(state.queue.filter((q) => q.e.id !== item.e.id));
        } catch (err) {
          // Vom Server abgelehnt (z.B. Budget inzwischen gelöscht): behalten und auf der Übersicht melden
          if (!err.status || [401, 429].includes(err.status) || err.status >= 500) break;
          setQueue(state.queue.map((q) => (q.e.id === item.e.id ? { ...q, error: err.message } : q)));
        }
      }
    } finally { flushing = null; }
    render();
  })();
  return flushing;
}
export const discardQueued = (id) => { setQueue(state.queue.filter((q) => q.e.id !== id)); render(); };

export async function removeExpense(id) {
  await flushing;
  if (state.queue.some((q) => q.e.id === id)) { discardQueued(id); toast('Gelöscht'); return true; }
  return act('DELETE', `/api/expenses/${id}`, undefined, { done: 'Gelöscht' });
}

// Abgleich alle 30 Sekunden und beim Zurückkehren in die App
async function sync() {
  if (document.hidden || !state.data) return;
  await flush();
  await refresh();
}
setInterval(sync, 30000);
document.addEventListener('visibilitychange', sync);
window.addEventListener('online', sync);

// ---------- Anmeldung ----------
/** Sitzung abgelaufen oder abgemeldet → Anmeldeseite, nichts bleibt auf dem Gerät (ausser Ungesendetem) */
function signedOut() {
  state.data = null;
  state.month = null;
  keep.set('pegel-cache', null);
  state.status = { needsSetup: false, me: null };
  document.querySelectorAll('dialog[open]').forEach((d) => d.dispatchEvent(new Event('cancel', { cancelable: true })));
  render();
}

export async function logout() {
  await flush();
  const open = myQueue().length;
  if (!(await confirmDialog('Abmelden', open ? `${open} Ausgabe(n) sind noch nicht gespeichert und gehen beim Abmelden verloren.` : 'Auf diesem Gerät abmelden?', 'Abmelden', open > 0))) return;
  // Ohne Verbindung bliebe die Sitzung bestehen – dann lieber ehrlich melden
  try { await api('POST', '/api/logout'); } catch (e) { toast('Abmelden geht nur mit Verbindung: ' + e.message, { error: true }); return; }
  setQueue(state.queue.filter((q) => q.uid !== state.data?.me.id));
  signedOut();
}

// ---------- Darstellung ----------
const main = () => document.getElementById('main');

export function render() {
  const authView = route() === 'einladung' ? 'auth:einladung/' + routeArg() : state.status?.needsSetup ? 'auth:setup' : state.status && !state.status.me ? 'auth:login' : null;
  if (authView) {
    // Schon angezeigte Formulare nicht neu aufbauen – sonst wäre Eingetipptes weg
    if (main().dataset.view === authView) return;
    main().dataset.view = authView;
    document.getElementById('add').hidden = true;
    if (authView === 'auth:setup') renderSetup(main());
    else if (authView === 'auth:login') renderLogin(main());
    else renderInvite(main(), routeArg());
    return;
  }
  if (!state.data) return;
  // Ist gerade ein Dialog offen, nicht dazwischenfunken
  if (document.querySelector('dialog[open]')) { state.dirty = true; return; }
  state.dirty = false;
  const r = ROUTES[route()] ? route() : 'budgets';
  const viewKey = r + '/' + routeArg();
  const same = main().dataset.view === viewKey;
  // Einstellungen nicht unter den Fingern neu aufbauen, wenn dort gerade getippt wird
  if (same && r === 'einstellungen' && main().contains(document.activeElement) && document.activeElement.matches('input')) return;
  const scroll = window.scrollY;
  document.body.dataset.route = r;
  main().dataset.view = viewKey;
  renderFrame(r);
  ROUTES[r].render(main(), same);
  window.scrollTo(0, same ? scroll : 0);
}

// Nach dem Schliessen eines Dialogs aufgeschobene Aktualisierung nachholen
new MutationObserver(() => { if (state.dirty && !document.querySelector('dialog[open]')) render(); }).observe(document.body, { childList: true });

function renderFrame(r) {
  const on = r === 'budget' ? 'budgets' : r;
  fill(document.getElementById('topbar'),
    h('a', { class: 'brand', href: '#budgets' }, h('img', { class: 'logo', src: '/icons/icon.svg', alt: '' }), h('span', null, 'Pegel')),
    h('span', { class: 'spacer' }),
    h('span', { class: 'conn' }, 'offline'));
  fill(document.getElementById('tabbar'), Object.entries(ROUTES).filter(([, v]) => !v.hidden).map(([k, v]) =>
    h('a', { href: '#' + k, class: 'tab' + (k === on ? ' on' : ''), 'aria-current': k === on ? 'page' : null },
      h('span', { class: 'tab-icon', 'aria-hidden': 'true' }, v.icon), h('span', null, v.label))));
  const add = document.getElementById('add');
  add.hidden = !ROUTES[r].add || !state.data.budgets.some((b) => !b.archived);
  add.onclick = () => openEntry({ budget: r === 'budget' ? routeArg() : null });
}

// ---------- Start ----------
/** «Ausgabe erfassen» vom App-Symbol (lange drücken): direkt die Eingabe öffnen */
function handleShortcut() {
  if (route() !== 'neu' || !state.data) return;
  history.replaceState(null, '', '#budgets');
  render();
  if (state.data.budgets.some((b) => !b.archived)) openEntry({});
}
window.addEventListener('hashchange', () => { if (route() === 'neu') handleShortcut(); else render(); });
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); state.installPrompt = e; render(); });
window.addEventListener('appinstalled', () => { state.installPrompt = null; render(); });

/** Start (auch nach Anmelden/Einrichten): Status holen, dann Daten oder Anmeldeseite */
export async function start() {
  try {
    state.status = await api('GET', '/api/status');
  } catch {
    // Kein Empfang: mit dem letzten Stand dieses Geräts weiterarbeiten
    const cache = state.data || keep.get('pegel-cache');
    if (cache?.me && route() !== 'einladung') {
      const first = !state.data;
      state.data = cache;
      state.status = { me: cache.me };
      if (first) { render(); handleShortcut(); }
    } else fill(main(), h('p', { class: 'loading' }, 'Pegel ist nicht erreichbar. Ich versuche es weiter …'));
    setTimeout(start, 5000);
    return;
  }
  if (!state.status.me) { state.data = null; keep.set('pegel-cache', null); }
  else {
    const cache = state.data || keep.get('pegel-cache');
    if (cache?.me?.id === state.status.me.id) { state.data = cache; render(); handleShortcut(); } else { state.data = null; keep.set('pegel-cache', null); }
    await refresh(true);
    if (state.status.me && !state.data) { setTimeout(start, 5000); return; }
    flush();
  }
  render();
  handleShortcut();
}

start();
if ('serviceWorker' in navigator && location.protocol === 'https:') navigator.serviceWorker.register('/sw.js').catch(() => {});
