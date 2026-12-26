// Ein Budget: Stand, Ausgaben des Monats und die letzten sechs Monate
import { h, fill } from '../ui.js';
import { view, month, setMonth, routeArg } from '../app.js';
import { chf, monthStand, monthOf, addMonths, fmtMonth, shortMonth, limitFor, levelOf } from '../pegel.js';
import { bar, monthNav, progress, leftText, expenseList } from './shared.js';
import { budgetDialog } from './budget-dialog.js';

export function renderBudget(root) {
  const data = view();
  const b = data.budgets.find((x) => x.id === routeArg());
  if (!b) return fill(root, h('p', { class: 'empty' }, 'Dieses Budget gibt es nicht mehr. ', h('a', { href: '#budgets' }, 'Zur Übersicht')));
  const m = month();
  const all = data.expenses.filter((e) => e.budget === b.id);
  const inMonth = all.filter((e) => monthOf(e.date) === m);
  const row = monthStand(data, m).rows.find((r) => r.budget.id === b.id) || { spent: 0, limit: limitFor(b, m), left: limitFor(b, m), level: 'ok' };
  // Die letzten sechs Monate, soweit es das Budget gab oder etwas ausgegeben wurde
  const past = Array.from({ length: 6 }, (_, i) => addMonths(m, -i)).map((x) => {
    const spent = all.filter((e) => monthOf(e.date) === x).reduce((s, e) => s + e.amount, 0);
    const limit = limitFor(b, x);
    return { month: x, spent, limit, level: levelOf(spent, limit), known: x >= b.limits[0].from || spent !== 0 };
  }).filter((x) => x.known);

  fill(root, h('a', { class: 'back', href: '#budgets' }, '‹ Alle Budgets'),
    h('div', { class: 'detail-head' }, h('span', { class: 'icon big', 'aria-hidden': 'true' }, b.icon), h('h1', { class: 'grow' }, b.name),
      h('button', { class: 'btn small', onclick: () => budgetDialog(b) }, 'Ändern')),
    b.archived ? h('p', { class: 'notice' }, 'Dieses Budget ist beendet. Unter «Einstellungen» kannst du es wieder aufnehmen.') : null,
    h('section', { class: 'panel ' + row.level },
      h('p', { class: 'hero-amount' }, leftText(row.left)),
      bar(row, b.name, progress().share),
      h('p', { class: 'budget-sub' }, `${chf(row.spent)} von ${chf(row.limit)} ausgegeben`)),
    h('div', { class: 'sub-nav' }, monthNav()),
    inMonth.length ? expenseList(inMonth, false) : h('p', { class: 'empty' }, `Keine Ausgaben im ${fmtMonth(m)}.`),
    past.length > 1 ? h('section', { class: 'past' }, h('h2', null, 'Letzte Monate'),
      h('ul', null, past.map((x) => h('li', null, h('button', { class: 'past-row', onclick: () => setMonth(x.month) },
        h('span', { class: 'past-month' }, shortMonth(x.month)), bar(x, fmtMonth(x.month)), h('span', { class: 'past-amount' }, chf(x.spent))))))) : null);
}
