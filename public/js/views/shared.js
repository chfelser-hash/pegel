// Gemeinsame Bausteine: Füllstand-Balken, Monatswahl, Liste der Ausgaben
import { h } from '../ui.js';
import { setMonth, month, today, view } from '../app.js';
import { chf, fmtMonth, fmtDay, addMonths, monthOf, monthProgress, byDay } from '../pegel.js';
import { openEntry } from './entry.js';

const pct = (x) => `${Math.max(0, Math.min(100, x * 100)).toFixed(1)}%`;
export const share = (spent, limit) => (limit > 0 ? spent / limit : spent > 0 ? 1 : 0);

/** Balken: füllt sich mit dem Ausgegebenen, der Strich zeigt, wie weit der Monat ist */
export function bar(row, label, mark = null) {
  return h('div', {
    class: 'bar ' + row.level, role: 'meter', 'aria-label': label, 'aria-valuemin': 0, 'aria-valuemax': 100,
    'aria-valuenow': Math.max(0, Math.min(100, Math.round(share(row.spent, row.limit) * 100))), 'aria-valuetext': `${chf(row.spent)} von ${chf(row.limit)} ausgegeben`,
  }, h('span', { class: 'fill', style: { width: pct(share(row.spent, row.limit)) } }), mark === null ? null : h('span', { class: 'mark', style: { left: pct(mark) } }));
}

/** Pegellatte: derselbe Stand senkrecht, für das Total */
export function gauge(row, mark) {
  return h('div', { class: 'gauge ' + row.level, 'aria-hidden': 'true' },
    h('span', { class: 'fill', style: { height: pct(share(row.spent, row.limit)) } }),
    h('span', { class: 'ticks' }),
    mark === null ? null : h('span', { class: 'mark', style: { bottom: pct(mark) } }, h('span', null, 'heute')));
}

export function monthNav() {
  const m = month(), now = monthOf(today());
  return h('div', { class: 'month-nav' },
    h('button', { class: 'icon-btn', 'aria-label': 'Voriger Monat', onclick: () => setMonth(addMonths(m, -1)) }, '‹'),
    h('h1', null, fmtMonth(m)),
    h('button', { class: 'icon-btn', 'aria-label': 'Nächster Monat', disabled: m >= now, onclick: () => setMonth(addMonths(m, 1)) }, '›'),
    m === now ? null : h('button', { class: 'btn small', onclick: () => setMonth(now) }, 'Heute'));
}
export const progress = () => monthProgress(month(), today());

export const leftText = (left) => (left < 0 ? `${chf(-left)} zu viel` : `noch ${chf(left)}`);

/** Ausgaben nach Tag; Antippen öffnet zum Ändern */
export function expenseList(expenses, showBudget = true) {
  const budgets = new Map(view().budgets.map((b) => [b.id, b]));
  return h('div', { class: 'days' }, byDay(expenses).map((d) => h('section', { class: 'day' },
    h('h2', { class: 'day-head' }, h('span', null, fmtDay(d.date, today())), h('span', { class: 'muted' }, chf(d.sum))),
    h('ul', { class: 'list' }, d.items.map((e) => {
      const b = budgets.get(e.budget);
      const title = showBudget ? b.name : e.note || b.name;
      return h('li', null, h('button', { class: 'expense', onclick: () => openEntry({ expense: e }) },
        h('span', { class: 'icon', 'aria-hidden': 'true' }, b.icon),
        h('span', { class: 'grow' }, h('span', { class: 'expense-title' }, title),
          showBudget && e.note ? h('span', { class: 'expense-note' }, e.note) : null,
          e.pending ? h('span', { class: 'expense-note' }, 'wird gesendet, sobald Verbindung besteht') : null),
        h('span', { class: 'expense-amount' + (e.amount < 0 ? ' pos' : '') }, e.amount < 0 ? '+' + chf(-e.amount) : chf(e.amount))));
    })))));
}
