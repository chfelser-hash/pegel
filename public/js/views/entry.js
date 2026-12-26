// Ausgabe erfassen oder ändern: Betrag tippen, Budget antippen, speichern.
import { h, toast, fill } from '../ui.js';
import { act, addExpense, removeExpense, view, today, month } from '../app.js';
import { chf, pressKey, parseAmount, addDays, fmtDay, monthOf, daysIn, monthStand } from '../pegel.js';
import { leftText } from './shared.js';

const toText = (r) => { const a = Math.abs(r); return a % 100 ? (a / 100).toFixed(2) : String(a / 100); };

export function openEntry({ budget = null, expense = null }) {
  const data = view();
  const now = today();
  const budgets = data.budgets.filter((b) => !b.archived || b.id === expense?.budget);
  // In einem vergangenen Monat unterwegs: Vorschlag ist dessen letzter Tag
  const defaultDate = month() === monthOf(now) ? now : `${month()}-${daysIn(month())}`;
  const v = {
    text: expense ? toText(expense.amount) : '',
    refund: expense ? expense.amount < 0 : false,
    budget: expense?.budget || (budgets.some((b) => b.id === budget) ? budget : budgets.length === 1 ? budgets[0].id : null),
    date: expense?.date || defaultDate,
  };

  const amount = h('output', { class: 'amount', 'aria-live': 'polite' });
  const picks = h('div', { class: 'picks', role: 'group', 'aria-label': 'Budget' });
  const dates = h('div', { class: 'chips' });
  const note = h('input', { class: 'note', maxlength: 80, placeholder: 'Notiz (freiwillig)', 'aria-label': 'Notiz', value: expense?.note || '', autocomplete: 'off', enterkeyhint: 'done' });
  const save = h('button', { type: 'submit', class: 'btn primary wide save' });
  const dateInput = h('input', { type: 'date', class: 'date-input', 'aria-label': 'Datum', min: '2000-01-01', max: `${Number(now.slice(0, 4)) + 1}-12-31`, onchange: () => { if (dateInput.value) { v.date = dateInput.value; draw(); } } });

  const chip = (label, on, onclick) => h('button', { type: 'button', class: 'chip' + (on ? ' on' : ''), 'aria-pressed': String(on), onclick }, label);

  function draw() {
    const rappen = parseAmount(v.text);
    const b = budgets.find((x) => x.id === v.budget);
    fill(amount, h('span', { class: 'cur' }, v.refund ? '+ CHF' : 'CHF'), h('span', { class: v.text ? '' : 'muted' }, v.text || '0'));
    fill(picks, budgets.map((x) => chip([x.icon, ' ', x.name].join('').trim(), x.id === v.budget, () => { v.budget = x.id; draw(); })));
    const other = v.date !== now && v.date !== addDays(now, -1);
    dateInput.value = v.date;
    fill(dates, chip('Heute', v.date === now, () => { v.date = now; draw(); }), chip('Gestern', v.date === addDays(now, -1), () => { v.date = addDays(now, -1); draw(); }),
      h('label', { class: 'chip date-chip' + (other ? ' on' : '') }, h('span', null, other ? fmtDay(v.date, now) : 'Datum …'), dateInput),
      chip('Rückerstattung', v.refund, () => { v.refund = !v.refund; draw(); }));
    save.disabled = !rappen || !b;
    save.textContent = !rappen ? 'Betrag eingeben' : !b ? 'Budget antippen' : expense ? 'Speichern' : `${chf(rappen)} bei ${b.name} speichern`;
  }

  const press = (k) => { v.text = pressKey(v.text, k); draw(); };
  const keys = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '.', '0', 'del'];
  const pad = h('div', { class: 'keypad' }, keys.map((k) => h('button', { type: 'button', 'aria-label': k === 'del' ? 'Letzte Ziffer löschen' : k === '.' ? 'Punkt' : k, onclick: () => press(k) }, k === 'del' ? '⌫' : k)));

  const close = () => { dlg.close(); dlg.remove(); };
  async function submit() {
    const rappen = parseAmount(v.text);
    if (save.disabled || !rappen) return;
    const e = { budget: v.budget, amount: v.refund ? -rappen : rappen, date: v.date, note: note.value.trim() };
    if (expense) {
      save.disabled = true;
      if (await act('PUT', `/api/expenses/${expense.id}`, e, { done: 'Gespeichert' })) close(); else save.disabled = false;
      return;
    }
    close();
    const id = addExpense(e);
    const row = monthStand(view(), monthOf(e.date)).rows.find((r) => r.budget.id === e.budget);
    toast(`${row.budget.name}: ${leftText(row.left)}`, { action: { label: 'Rückgängig', fn: () => removeExpense(id) } });
  }

  const dlg = h('dialog', { class: 'modal entry', 'aria-label': expense ? 'Ausgabe ändern' : 'Ausgabe erfassen' },
    h('form', { method: 'dialog', novalidate: true, onsubmit: (ev) => { ev.preventDefault(); submit(); } },
      h('header', null, h('h2', null, expense ? 'Ausgabe ändern' : 'Neue Ausgabe'),
        h('span', { class: 'spacer' }),
        expense ? h('button', { type: 'button', class: 'btn small danger', onclick: () => { close(); removeExpense(expense.id); } }, 'Löschen') : null,
        h('button', { type: 'button', class: 'icon-btn', 'aria-label': 'Schliessen', onclick: close }, '✕')),
      h('div', { class: 'entry-top' }, amount, picks, dates, note),
      h('div', { class: 'entry-bottom' }, pad, save)));
  dlg.addEventListener('cancel', (ev) => { ev.preventDefault(); close(); });
  dlg.addEventListener('click', (ev) => { if (ev.target === dlg) close(); });
  // Am PC: einfach tippen
  dlg.addEventListener('keydown', (ev) => {
    if (ev.target.matches('input') || ev.ctrlKey || ev.metaKey || ev.altKey) return;
    if (/^\d$/.test(ev.key)) press(ev.key);
    else if (ev.key === '.' || ev.key === ',') press('.');
    else if (ev.key === 'Backspace') press('del');
    else if (ev.key === 'Enter' && !save.disabled) submit();
    else return;
    ev.preventDefault();
  });
  draw();
  document.body.append(dlg);
  dlg.showModal();
  // Kein Feld fokussieren – sonst springt auf dem Handy die Tastatur auf
  dlg.tabIndex = -1;
  dlg.focus();
}
