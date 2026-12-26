// Rechnen und Formatieren – ohne DOM, damit es sich einfach testen lässt. Beträge immer in Rappen.
const MONTHS = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
const DAYS = ['Sonntag', 'Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag', 'Samstag'];
const p2 = (n) => String(n).padStart(2, '0');
const utc = (iso) => new Date(iso + 'T00:00:00Z');

export const localDate = (d = new Date()) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
export const monthOf = (iso) => iso.slice(0, 7);
export function addMonths(month, n) {
  const [y, m] = month.split('-').map(Number);
  const i = y * 12 + (m - 1) + n;
  return `${Math.floor(i / 12)}-${p2((i % 12) + 1)}`;
}
export const daysIn = (month) => utc(addMonths(month, 1) + '-01').getTime() / 864e5 - utc(month + '-01').getTime() / 864e5;
export const addDays = (iso, n) => new Date(utc(iso).getTime() + n * 864e5).toISOString().slice(0, 10);
export const fmtMonth = (month) => `${MONTHS[Number(month.slice(5)) - 1]} ${month.slice(0, 4)}`;
export const shortMonth = (month) => MONTHS[Number(month.slice(5)) - 1].slice(0, 3);
export function fmtDay(iso, today) {
  if (iso === today) return 'Heute';
  if (iso === addDays(today, -1)) return 'Gestern';
  const d = utc(iso);
  return `${DAYS[d.getUTCDay()]}, ${d.getUTCDate()}. ${MONTHS[d.getUTCMonth()]}${iso.slice(0, 4) === today.slice(0, 4) ? '' : ' ' + iso.slice(0, 4)}`;
}

/** 123450 → «1’234.50», 20000 → «200.–» */
export function chf(rappen) {
  const abs = Math.abs(Math.round(rappen));
  const whole = String(Math.floor(abs / 100)).replace(/\B(?=(\d{3})+$)/g, '’');
  return (rappen < 0 ? '−' : '') + whole + '.' + (abs % 100 ? p2(abs % 100) : '–');
}

/** Eingetippter Betrag → Rappen (oder null): «200», «1’200.50», «12,5», «200.–» */
export function parseAmount(s) {
  const t = String(s ?? '').replace(/['’\s]|CHF|Fr\.?/gi, '').replace(',', '.').replace(/\.[-–—]*$/, '');
  if (!/^\d{1,7}(\.\d{1,2})?$/.test(t)) return null;
  const [f, r = ''] = t.split('.');
  return Number(f) * 100 + Number(r.padEnd(2, '0'));
}

/** Ziffernblock: Taste an den bisherigen Text anfügen */
export function pressKey(text, key) {
  if (key === 'del') return text.slice(0, -1);
  if (key === '.') return text.includes('.') ? text : (text || '0') + '.';
  if (/\.\d\d$/.test(text)) return text;
  if (text === '0') return key;
  if (!text.includes('.') && text.length >= 6) return text;
  return text + key;
}

/** Monatsbetrag eines Budgets (Änderungen gelten ab ihrem Monat, frühere Monate bleiben) */
export function limitFor(budget, month) {
  let v = budget.limits[0]?.amount ?? 0;
  for (const l of budget.limits) if (l.from <= month) v = l.amount;
  return v;
}

/** Stufe für Farbe und Text: ok, high (ab 85 %), over */
export const levelOf = (spent, limit) => (spent > limit ? 'over' : limit && spent / limit >= 0.85 ? 'high' : 'ok');

/** Alle Budgets eines Monats mit Stand, dazu das Total */
export function monthStand(data, month) {
  const spentBy = new Map();
  for (const e of data.expenses) if (monthOf(e.date) === month) spentBy.set(e.budget, (spentBy.get(e.budget) || 0) + e.amount);
  const rows = data.budgets
    .filter((b) => spentBy.has(b.id) || (month >= b.limits[0].from && !(b.archived && month >= b.archived)))
    .map((b) => {
      const limit = limitFor(b, month), spent = spentBy.get(b.id) || 0;
      return { budget: b, limit, spent, left: limit - spent, level: levelOf(spent, limit) };
    });
  const limit = rows.reduce((s, r) => s + r.limit, 0), spent = rows.reduce((s, r) => s + r.spent, 0);
  return { rows, total: { limit, spent, left: limit - spent, level: levelOf(spent, limit) } };
}

/** Wie weit ist der Monat? share für den «heute»-Strich (null = nicht der laufende Monat), daysLeft inkl. heute */
export function monthProgress(month, today) {
  if (monthOf(today) !== month) return { share: null, daysLeft: 0 };
  const day = Number(today.slice(8)), n = daysIn(month);
  return { share: day / n, daysLeft: n - day + 1 };
}

/** Ausgaben nach Tag gruppiert, neuste zuerst */
export function byDay(expenses) {
  const days = new Map();
  for (const e of [...expenses].sort((a, b) => b.date.localeCompare(a.date) || b.at - a.at)) {
    if (!days.has(e.date)) days.set(e.date, []);
    days.get(e.date).push(e);
  }
  return [...days].map(([date, items]) => ({ date, items, sum: items.reduce((s, e) => s + e.amount, 0) }));
}

/** Serverdaten plus noch nicht gesendete Ausgaben dieses Geräts */
export function withQueue(data, queue) {
  const have = new Set(data.expenses.map((e) => e.id));
  const extra = queue.filter((q) => q.uid === data.me.id && !q.error && !have.has(q.e.id)).map((q) => ({ ...q.e, pending: true }));
  return extra.length ? { ...data, expenses: [...data.expenses, ...extra] } : data;
}
