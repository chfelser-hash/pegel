// Datenspeicher (Aufbau wie bei Kässeli, Reel und Lvl): eine JSON-Datei data/pegel.json, atomar geschrieben,
// tägliche Sicherung (30 Tage) in data/backups. Beträge immer in Rappen (ganze Zahlen).
import fs from 'node:fs';
import path from 'node:path';

const KEEP_DAYS = 30;
export const MAX_AMOUNT = 100_000_000; // eine Million Franken
export const isDate = (s) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(String(s))) return false;
  const d = new Date(s + 'T00:00:00Z');
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s;
};
export const isMonth = (s) => isDate(s + '-01');
const isInt = (n) => Number.isSafeInteger(n) && Math.abs(n) <= MAX_AMOUNT;
const str = (v, n) => String(v ?? '').slice(0, n);
const list = (v) => (Array.isArray(v) ? v : []);

/** Eingelesene Daten prüfen und auf den aktuellen Aufbau bringen */
export function migrate(d) {
  const out = { schema: 1, users: [], invites: [], sessions: [] };
  for (const u of list(d?.users)) {
    if (!u || typeof u.id !== 'string' || typeof u.hash !== 'string' || typeof u.salt !== 'string' || !u.name) continue;
    const budgets = list(u.budgets).filter((b) => b && typeof b.id === 'string' && b.name && list(b.limits).length).map((b) => ({
      id: b.id, name: str(b.name, 30), icon: str(b.icon, 16),
      limits: list(b.limits).filter((l) => l && isMonth(l.from) && isInt(l.amount) && l.amount >= 0).map(({ from, amount }) => ({ from, amount })),
      archived: isMonth(b.archived) ? b.archived : null,
    })).filter((b) => b.limits.length);
    const ids = new Set(budgets.map((b) => b.id));
    out.users.push({
      id: u.id, name: str(u.name, 30), hash: u.hash, salt: u.salt, admin: !!u.admin,
      createdAt: Number(u.createdAt) || Date.now(), lastSeen: Number(u.lastSeen) || null, rev: Number(u.rev) || 1,
      budgets,
      expenses: list(u.expenses).filter((e) => e && typeof e.id === 'string' && ids.has(e.budget) && isInt(e.amount) && isDate(e.date))
        .map((e) => ({ id: e.id, budget: e.budget, amount: e.amount, date: e.date, note: str(e.note, 80), at: Number(e.at) || 0 })),
    });
  }
  const ids = new Set(out.users.map((u) => u.id));
  const now = Date.now();
  for (const i of list(d?.invites)) {
    if (i && typeof i.hash === 'string' && typeof i.id === 'string' && Number(i.expires) > now && (!i.userId || ids.has(i.userId))) {
      out.invites.push({ id: i.id, hash: i.hash, userId: i.userId || null, note: str(i.note, 40), createdAt: Number(i.createdAt) || now, expires: Number(i.expires) });
    }
  }
  for (const s of list(d?.sessions)) {
    if (s && typeof s.hash === 'string' && ids.has(s.userId) && Number(s.expires) > now) out.sessions.push({ hash: s.hash, userId: s.userId, expires: Number(s.expires) });
  }
  return out;
}

export class Store {
  constructor(dir) {
    this.file = path.join(dir, 'pegel.json');
    this.backupDir = path.join(dir, 'backups');
    fs.mkdirSync(this.backupDir, { recursive: true, mode: 0o700 });
    let raw = null;
    if (fs.existsSync(this.file)) {
      // Unlesbare Datei: lieber gar nicht starten, als mit leeren Daten alles zu überschreiben
      try { raw = JSON.parse(fs.readFileSync(this.file, 'utf8')); } catch (e) {
        throw new Error(`${this.file} ist beschädigt (${e.message}). Pegel startet nicht, damit nichts überschrieben wird – bitte die neuste Datei aus ${this.backupDir} zurückkopieren.`);
      }
    }
    this.data = migrate(raw);
  }

  save() {
    const tmp = this.file + '.tmp';
    const fd = fs.openSync(tmp, 'w', 0o600);
    try { fs.writeSync(fd, JSON.stringify(this.data)); fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    fs.renameSync(tmp, this.file);
  }

  /** Vor der ersten Änderung des Tages den bisherigen Stand sichern */
  #dailyBackup() {
    const target = path.join(this.backupDir, `pegel-${new Date().toISOString().slice(0, 10)}.json`);
    if (fs.existsSync(target) || !fs.existsSync(this.file)) return;
    fs.copyFileSync(this.file, target);
    const files = fs.readdirSync(this.backupDir).filter((f) => /^pegel-\d{4}-\d{2}-\d{2}\.json$/.test(f)).sort();
    for (const old of files.slice(0, Math.max(0, files.length - KEEP_DAYS))) fs.unlinkSync(path.join(this.backupDir, old));
  }

  /** Daten ändern: fn(data) ändert direkt, danach wird gespeichert */
  mutate(fn) {
    this.#dailyBackup();
    const r = fn(this.data);
    this.save();
    return r;
  }

  /** Sicherung vor einem Update */
  snapshot(label) {
    const name = `${label.replace(/[^\w.-]/g, '')}-${new Date().toISOString().replace(/[:T]/g, '-').slice(0, 19)}.json`;
    fs.copyFileSync(this.file, path.join(this.backupDir, name));
    return name;
  }
}
