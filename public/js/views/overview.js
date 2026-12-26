// Startseite: wie viel ist diesen Monat noch übrig – im Ganzen und pro Budget.
import { h, fill } from '../ui.js';
import { state, view, month, today, myQueue, discardQueued } from '../app.js';
import { chf, monthStand, monthOf } from '../pegel.js';
import { bar, gauge, monthNav, progress, leftText } from './shared.js';
import { openEntry } from './entry.js';
import { budgetDialog, SUGGESTIONS } from './budget-dialog.js';

export function renderOverview(root) {
  const data = view();
  const { rows, total } = monthStand(data, month());
  if (!data.budgets.length) return fill(root, notices(), welcome());
  const p = progress();
  const current = month() === monthOf(today());
  fill(root, notices(), monthNav(),
    rows.length ? hero(total, p, current) : null,
    rows.length ? h('ul', { class: 'budgets' }, rows.map((r) => card(r, p, current))) : h('p', { class: 'empty' }, 'In diesem Monat gibt es keine Budgets.'),
    current ? h('button', { class: 'btn ghost wide', onclick: () => budgetDialog() }, '+ Budget') : null);
}

function hero(t, p, current) {
  return h('section', { class: 'hero ' + t.level },
    h('div', { class: 'grow' },
      h('p', { class: 'hero-label' }, t.left < 0 ? 'Über dem Budget' : current ? 'Noch übrig' : 'Übrig geblieben'),
      h('p', { class: 'hero-amount' }, chf(Math.abs(t.left))),
      h('p', { class: 'hero-sub' }, `${chf(t.spent)} von ${chf(t.limit)} ausgegeben`),
      current && t.left > 0 ? h('p', { class: 'hero-sub' }, p.daysLeft === 1 ? 'Heute ist der letzte Tag' : `Reicht für ${chf(Math.floor(t.left / p.daysLeft / 100) * 100)} pro Tag, noch ${p.daysLeft} Tage`) : null),
    gauge(t, p.share));
}

function card(r, p, current) {
  const b = r.budget;
  return h('li', { class: 'budget ' + r.level },
    h('a', { class: 'budget-main', href: '#budget/' + b.id },
      h('span', { class: 'budget-head' },
        h('span', { class: 'icon', 'aria-hidden': 'true' }, b.icon),
        h('span', { class: 'budget-name' }, b.name),
        h('span', { class: 'budget-left' }, leftText(r.left))),
      bar(r, b.name, p.share),
      h('span', { class: 'budget-sub' }, `${chf(r.spent)} von ${chf(r.limit)} ausgegeben`)),
    current && !b.archived ? h('button', { class: 'quick', 'aria-label': `Ausgabe bei ${b.name} erfassen`, onclick: () => openEntry({ budget: b.id }) }, '+') : null);
}

function notices() {
  const q = myQueue();
  const waiting = q.filter((x) => !x.error).length;
  return h('div', null,
    waiting && !state.online ? h('p', { class: 'notice' }, `${waiting === 1 ? 'Eine Ausgabe wartet' : waiting + ' Ausgaben warten'} auf Verbindung und ${waiting === 1 ? 'wird' : 'werden'} dann gesendet.`) : null,
    q.filter((x) => x.error).map((x) => h('div', { class: 'notice bad' },
      h('p', null, `${chf(x.e.amount)}${x.e.note ? ' (' + x.e.note + ')' : ''} wurde nicht gespeichert: ${x.error}. Bitte neu erfassen.`),
      h('button', { class: 'btn small', onclick: () => discardQueued(x.e.id) }, 'Verstanden'))));
}

function welcome() {
  return h('section', { class: 'welcome' },
    h('h1', null, 'Wofür willst du ein Budget?'),
    h('p', { class: 'muted' }, 'Tippe etwas an und lege fest, wie viel du dafür pro Monat höchstens ausgeben willst.'),
    h('div', { class: 'suggestions' }, SUGGESTIONS.map(([icon, name]) => h('button', { class: 'suggestion', onclick: () => budgetDialog(null, { icon, name }) }, h('span', { class: 'icon', 'aria-hidden': 'true' }, icon), name)),
      h('button', { class: 'suggestion', onclick: () => budgetDialog() }, h('span', { class: 'icon', 'aria-hidden': 'true' }, '+'), 'Eigenes')));
}
