// Hilfen für die End-to-End-Tests: Server mit leerem Datenordner starten, API-Zugriff
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
export const PASSWORD = 'test-geheim-123';

/** Startet Pegel im selben Prozess (für die Testabdeckung). Pro Testdatei genau einmal aufrufen. */
export async function startServer() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pegel-e2e-'));
  const dataDir = path.join(dir, 'data');
  const port = 18000 + Math.floor(Math.random() * 20000);
  Object.assign(process.env, { PORT: String(port), DATA_DIR: dataDir, HOST: '127.0.0.1', LOGIN_MAX_FAILS: '8' });
  const log = [];
  const orig = console.log;
  console.log = (...a) => log.push(a.join(' '));
  const mod = await import(path.join(ROOT, 'server/index.js'));
  const base = `http://localhost:${port}`;
  for (let i = 0; i < 100; i++) {
    try { if ((await fetch(base + '/api/status')).ok) break; } catch { /* noch nicht bereit */ }
    await new Promise((r) => setTimeout(r, 50));
  }
  return {
    base, dataDir, port, mod,
    log: () => log.join('\n'),
    setupCode: () => log.join('\n').match(/Einrichtungscode: (\S+)/)?.[1],
    async setupAdmin(name = 'Admin') {
      const api = apiClient(base);
      const r = await api('POST', '/api/setup', { code: this.setupCode(), name, password: PASSWORD });
      if (r.status !== 200) throw new Error('Einrichten fehlgeschlagen: ' + JSON.stringify(r.data));
      return api;
    },
    async stop() {
      mod.server.closeAllConnections?.();
      await new Promise((r) => mod.server.close(() => r()));
      console.log = orig;
      fs.rmSync(dir, { recursive: true, force: true });
    },
  };
}

/** Kleiner API-Client mit eigenem Cookie (wie ein eigener Browser) */
export function apiClient(base) {
  let cookie = '';
  return async (method, url, body, headers = {}) => {
    const res = await fetch(base + url, {
      method,
      headers: { 'X-Pegel': '1', 'Content-Type': 'application/json', ...(cookie ? { Cookie: cookie } : {}), ...headers },
      body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body),
    });
    const set = res.headers.get('set-cookie');
    if (set) cookie = set.split(';')[0].endsWith('=') ? '' : set.split(';')[0];
    const text = await res.text();
    let data;
    try { data = JSON.parse(text); } catch { data = text; }
    return { status: res.status, data, headers: res.headers };
  };
}
