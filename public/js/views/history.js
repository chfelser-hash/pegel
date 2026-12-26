// Alle Ausgaben eines Monats, nach Tag
import { h, fill } from '../ui.js';
import { view, month } from '../app.js';
import { chf, monthOf } from '../pegel.js';
import { monthNav, expenseList } from './shared.js';

export function renderHistory(root) {
  const rows = view().expenses.filter((e) => monthOf(e.date) === month());
  fill(root, monthNav(),
    rows.length ? h('p', { class: 'sum' }, 'Total ', h('strong', null, chf(rows.reduce((s, e) => s + e.amount, 0))), ` in ${rows.length} ${rows.length === 1 ? 'Eintrag' : 'Einträgen'}`) : null,
    rows.length ? expenseList(rows) : h('p', { class: 'empty' }, 'Noch keine Ausgaben in diesem Monat.'));
}
