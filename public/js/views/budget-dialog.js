// Budget anlegen, ändern, beenden oder löschen
import { h, modal, fill, toast } from '../ui.js';
import { act, api, refresh, view, today } from '../app.js';
import { parseAmount, limitFor, monthOf } from '../pegel.js';

export const SUGGESTIONS = [['💄', 'Kosmetik'], ['👕', 'Kleider'], ['🛒', 'Lebensmittel'], ['🍽️', 'Auswärts essen'], ['🎬', 'Freizeit'], ['🎁', 'Geschenke'], ['🚆', 'Unterwegs'], ['✂️', 'Coiffeur'], ['⚽', 'Sport'], ['🏠', 'Haushalt'], ['🐈', 'Haustiere']];
/** Vorschläge, für die es noch kein laufendes Budget gibt */
const openSuggestions = () => { const have = new Set(view().budgets.filter((b) => !b.archived).map((b) => b.name.toLowerCase())); return SUGGESTIONS.filter(([, n]) => !have.has(n.toLowerCase())); };
const ICONS = ['💄', '👕', '👟', '🛒', '🍽️', '☕', '🎬', '🎮', '📚', '🎁', '🚆', '🚗', '🏠', '🛋️', '🌱', '🐈', '⚽', '💊', '✂️', '📱', '🧸', '✈️', '🍷', '💰'];

export async function budgetDialog(budget = null, preset = {}) {
  let icon = budget?.icon ?? preset.icon ?? '💰';
  const limit = budget ? limitFor(budget, monthOf(today())) : null;
  const name = h('input', { value: budget?.name || preset.name || '', maxlength: 30, autocomplete: 'off', 'aria-label': 'Name' });
  const amount = h('input', { value: limit ? (limit % 100 ? (limit / 100).toFixed(2) : String(limit / 100)) : '', inputmode: 'decimal', autocomplete: 'off', placeholder: '200', 'aria-label': 'Höchstens pro Monat' });
  const err = h('p', { class: 'form-error', role: 'alert', hidden: true });
  const icons = h('div', { class: 'icon-picks', role: 'group', 'aria-label': 'Symbol' });
  const draw = () => fill(icons, [...new Set([icon, ...ICONS])].filter(Boolean).map((i) => h('button', { type: 'button', class: i === icon ? 'on' : '', 'aria-pressed': String(i === icon), onclick: () => { icon = i; draw(); } }, i)));
  draw();
  // Beim Anlegen: Vorschläge zum Antippen füllen Name und Symbol aus, danach fehlt nur noch der Betrag
  const ideas = budget || preset.name ? [] : openSuggestions();
  const picks = h('div', { class: 'picks', role: 'group', 'aria-label': 'Vorschläge' });
  const drawPicks = () => fill(picks, ideas.map(([i, n]) => h('button', { type: 'button', class: 'chip' + (n === name.value ? ' on' : ''), 'aria-pressed': String(n === name.value), onclick: () => { icon = i; name.value = n; draw(); drawPicks(); amount.focus(); } }, `${i} ${n}`)));
  name.addEventListener('input', drawPicks);
  drawPicks();
  const showError = (t) => { err.textContent = t; err.hidden = false; return false; };
  const done = modal(budget ? 'Budget ändern' : 'Neues Budget', h('div', ideas.length ? { 'data-noautofocus': '' } : null,
    ideas.length ? h('div', { class: 'field' }, h('span', { class: 'field-label' }, 'Vorschläge'), picks) : null,
    h('label', { class: 'field' }, h('span', { class: 'field-label' }, ideas.length ? 'Oder eigener Name' : 'Name'), name),
    h('label', { class: 'field' }, h('span', { class: 'field-label' }, 'Höchstens pro Monat (CHF)'), amount,
      budget ? h('span', { class: 'hint' }, 'Gilt ab diesem Monat. Frühere Monate bleiben, wie sie waren.') : null),
    h('div', { class: 'field' }, h('span', { class: 'field-label' }, 'Symbol'), icons), err), [
    budget ? { label: 'Löschen …', danger: true, value: 'delete' } : null,
    { label: 'Abbrechen', value: null },
    { label: 'Speichern', primary: true, onClick: async () => {
      if (!name.value.trim()) return showError('Bitte einen Namen eingeben.');
      const rappen = parseAmount(amount.value);
      if (!rappen) return showError('Bitte einen Betrag eingeben, zum Beispiel 200.');
      try { await api(budget ? 'PUT' : 'POST', '/api/budgets' + (budget ? '/' + budget.id : ''), { name: name.value, icon, limit: rappen }); } catch (e) { return showError(e.message); }
      await refresh(true);
      return true;
    } },
  ].filter(Boolean));
  if (preset.name) setTimeout(() => amount.focus(), 40);
  if (await done === 'delete') removeBudget(budget);
}

export async function removeBudget(b) {
  const n = view().expenses.filter((e) => e.budget === b.id).length;
  if (!n) { if (await act('DELETE', `/api/budgets/${b.id}`)) { location.hash = '#budgets'; toast(`«${b.name}» gelöscht`); } return; }
  const r = await modal(`«${b.name}» löschen?`, h('p', null, `In diesem Budget ${n === 1 ? 'steht eine Ausgabe' : `stehen ${n} Ausgaben`}. Beim Beenden bleiben sie im Verlauf, das Budget verschwindet für neue Ausgaben. Endgültig löschen entfernt alles.`), [
    { label: 'Endgültig löschen', danger: true, value: 'delete' },
    { label: 'Abbrechen', value: null },
    { label: 'Beenden', primary: true, value: 'end' },
  ]);
  if (r === 'end' && await act('PUT', `/api/budgets/${b.id}`, { archived: true }, { done: `«${b.name}» beendet` })) location.hash = '#budgets';
  if (r === 'delete' && await act('DELETE', `/api/budgets/${b.id}`, undefined, { done: `«${b.name}» gelöscht` })) location.hash = '#budgets';
}
