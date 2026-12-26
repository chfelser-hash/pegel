// Konten und Anmeldung: Passwörter nur als scrypt-Hash, Sitzungen und Einladungen als zufälliges Token
// (auf dem Server liegt nur der SHA-256-Hash), Bremse gegen Durchprobieren von Passwörtern.
import crypto from 'node:crypto';
import { promisify } from 'node:util';

export const SESSION_DAYS = 60; // verlängert sich bei jeder Benutzung
export const INVITE_DAYS = 7;
export const COOKIE = 'pegel_session';
export const MIN_PASSWORD = 10;

const scrypt = promisify(crypto.scrypt); // im Hintergrund, damit eine Anmeldung die anderen nicht bremst
const KEYLEN = 64;
const SCRYPT = { N: 32768, r: 8, p: 3, maxmem: 64 * 1024 * 1024 };

const fail = (status, message) => Object.assign(new Error(message), { status });

export const token = (bytes = 32) => crypto.randomBytes(bytes).toString('base64url');
export const sha256 = (s) => crypto.createHash('sha256').update(String(s)).digest('hex');
export const newId = () => crypto.randomBytes(6).toString('hex');

export async function hashPassword(password, salt = crypto.randomBytes(16).toString('hex')) {
  return { hash: (await scrypt(String(password), salt, KEYLEN, SCRYPT)).toString('hex'), salt };
}
export async function checkPassword(password, user) {
  // Ohne Konto trotzdem rechnen: gleich viel Zeit, ob es den Namen gibt oder nicht
  const { hash } = await hashPassword(password, user?.salt);
  if (!user) return false;
  const a = Buffer.from(hash, 'hex'), b = Buffer.from(user.hash, 'hex');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

/** Einrichtungscode: gut lesbar, ohne verwechselbare Zeichen (0/O, 1/I/l) */
export function setupCode() {
  const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  return [...crypto.randomBytes(8)].map((x) => abc[x % abc.length]).join('').replace(/^(.{4})/, '$1-');
}
export const sameCode = (a, b) => {
  const n = (s) => Buffer.from(String(s || '').toUpperCase().replace(/[^A-Z0-9]/g, ''));
  const x = n(a), y = n(b);
  return x.length === y.length && x.length > 0 && crypto.timingSafeEqual(x, y);
};

export function cleanName(v) {
  const name = String(v ?? '').trim().replace(/\s+/g, ' ');
  if (name.length < 2 || name.length > 30) throw fail(400, 'Name: 2 bis 30 Zeichen');
  if (/[<>\p{C}]/u.test(name)) throw fail(400, 'Name enthält ungültige Zeichen');
  return name;
}
export const nameKey = (n) => String(n || '').trim().replace(/\s+/g, ' ').toLowerCase().normalize('NFC').slice(0, 40);

export function cleanPassword(v, name = '') {
  const pw = String(v ?? '');
  if (pw.length < MIN_PASSWORD) throw fail(400, `Passwort: mindestens ${MIN_PASSWORD} Zeichen`);
  if (pw.length > 200) throw fail(400, 'Passwort zu lang');
  const rest = name ? pw.toLowerCase().replaceAll(name.toLowerCase(), '') : pw;
  if (new Set(rest).size < 5) throw fail(400, 'Dieses Passwort ist zu einfach zu erraten');
  return pw;
}

export function readCookie(req, name) {
  for (const part of String(req.headers.cookie || '').split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) { try { return decodeURIComponent(v.join('=')); } catch { return null; } }
  }
  return null;
}

/** Läuft die Anfrage über https (Cloudflare / Reverse-Proxy)? Dann bekommt das Cookie «Secure». */
export const isHttps = (req) => req.headers['x-forwarded-proto'] === 'https' || /"scheme":"https"/.test(String(req.headers['cf-visitor'] || ''));

export function sessionCookie(req, value) {
  return `${COOKIE}=${value ? encodeURIComponent(value) : ''}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${value ? SESSION_DAYS * 86400 : 0}${isHttps(req) ? '; Secure' : ''}`;
}

/** Wer fragt? Über Cloudflare die echte Adresse, sonst die direkte Verbindung */
export const clientIp = (req) => String(req.headers['cf-connecting-ip'] || req.socket.remoteAddress || '').replace(/^::ffff:/, '').slice(0, 60);

/**
 * Bremse gegen Durchprobieren. Ein Versuch wird VOR der Prüfung gezählt (viele gleichzeitige Anfragen kommen so
 * nicht daran vorbei) und nach Erfolg wieder abgezogen.
 */
export function createLimiter(windowMs = 15 * 60e3) {
  const hits = new Map();
  return {
    /** Versuche zählen: { schlüssel: höchstzahl }. Liefert eine Funktion, die den Versuch zurücknimmt. */
    attempt(limits) {
      const now = Date.now();
      for (const [k, v] of hits) if (v.until < now) hits.delete(k);
      for (const [k, max] of Object.entries(limits)) {
        const v = hits.get(k);
        if (v && v.count >= max) {
          const min = Math.max(1, Math.ceil((v.until - now) / 60e3));
          throw fail(429, `Zu viele Fehlversuche – bitte in ${min} Minute${min === 1 ? '' : 'n'} nochmals versuchen`);
        }
      }
      for (const k of Object.keys(limits)) {
        const v = hits.get(k);
        if (v) v.count++; else hits.set(k, { count: 1, until: now + windowMs });
      }
      return () => { for (const k of Object.keys(limits)) { const v = hits.get(k); if (v && --v.count <= 0) hits.delete(k); } };
    },
  };
}
