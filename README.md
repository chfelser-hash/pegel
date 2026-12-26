# Pegel

Monatsbudgets mit Füllstand: festlegen, wie viel du pro Monat für Kosmetik, Kleider usw. höchstens ausgeben willst, Ausgaben in ein paar Sekunden erfassen und sofort sehen, was noch übrig ist. Geschwister von Kässeli, Reel und Lvl, läuft auf der eigenen Synology NAS und auf dem Handy wie eine App. Keine externen Abhängigkeiten, nur Node.js.

- **Budgets:** pro Budget ein Balken, der sich mit den Ausgaben füllt. Türkis = im Rahmen, Bernstein = ab 85 %, Rot = zu viel. Der Strich zeigt, wie weit der Monat ist. Jeder Monat beginnt wieder bei null.
- **Erfassen:** «+» beim Budget, Betrag tippen, speichern. Freiwillig: Notiz, anderes Datum, Rückerstattung. Klappt auch ohne Empfang, die Ausgabe wird später gesendet.
- **Ausgaben:** alle Einträge eines Monats; antippen zum Ändern oder Löschen.
- **Neuer Betrag:** gilt ab dem laufenden Monat, frühere Monate bleiben, wie sie waren.
- **Konten nur auf Einladung:** jede Person hat ihre eigenen Budgets. Auch Admins sehen in Pegel keine fremden Beträge.

> **Datenschutz:** Im Repo liegen keine persönlichen Daten. Der Ordner `data/` ist per `.gitignore` ausgeschlossen, und jeder Push wird darauf geprüft.

## 1. Auf der Synology installieren

Das Repo muss dafür öffentlich sein (GitHub → Settings → General → Change visibility), sonst können `git clone` und «Nach Updates suchen» es nicht lesen. Pegel nutzt Port **8088**.

```sh
sudo git clone https://github.com/chfelser-hash/pegel.git /volume1/docker/pegel
cd /volume1/docker/pegel && sudo docker compose up -d --build
sudo docker logs pegel
```

Im Protokoll steht der **Einrichtungscode**. `http://<IP-der-NAS>:8088` öffnen, Code eingeben, Namen und Passwort wählen. Dieses erste Konto ist Admin.

## 2. Von unterwegs über Cloudflare

Im bestehenden Tunnel einen Public Hostname anlegen: `pegel.<deine-domain>`, Service HTTP, `<IP-der-NAS>:8088`. Cloudflare Access und Tailscale braucht es nicht, Pegel hat eigene Konten. Optional eine WAF-Regel «Land ≠ Schweiz → blockieren» (dann aber im Ausland kein Zugriff).

Am besten immer die `https`-Adresse benutzen, auch zu Hause: über `http://<IP>` geht das Passwort unverschlüsselt durchs Heimnetz.

**Als App installieren** (nur über `https`): in Chrome auf Android Menü ⋮ → «App installieren», oder in Pegel unter «Einstellungen». Langes Drücken auf das App-Symbol bietet «Ausgabe erfassen» an.

## 3. Konten

- **Einladen:** «Einstellungen → Konten und Einladungen → Einladungslink erstellen». 7 Tage gültig, einmal verwendbar.
- **Passwort vergessen:** Ein Admin erstellt beim Konto einen «Passwort-Link». Die Budgets bleiben, alle Geräte werden abgemeldet.
- **Admin-Passwort vergessen:** `sudo docker exec pegel node server/reset-admin.js` gibt einen Link aus. Geht nur direkt auf der NAS.

## 4. Sicherheit

- Passwörter mindestens 10 Zeichen, gespeichert nur als scrypt-Hash. Sitzungen und Einladungen nur als SHA-256-Hash.
- Sitzungs-Cookie nicht für Skripte lesbar, `SameSite=Strict`, über https `Secure`. Läuft 60 Tage nach der letzten Benutzung ab.
- Nach 10 Fehlversuchen pro Adresse (30 pro Name) 15 Minuten gesperrt.
- Schreibende Aufrufe brauchen einen eigenen Header (Schutz gegen fremde Webseiten). Strenge Content-Security-Policy, nichts wird von fremden Servern geladen, Suchmaschinen sind ausgeschlossen.
- Ist die Datendatei beschädigt, startet Pegel nicht, statt sie zu überschreiben.

**Grenzen:** Die Daten liegen auf der NAS unverschlüsselt. Wer dort Administrator ist, kann die Datei lesen. Ein Admin kann mit einem Passwort-Link ein fremdes Konto übernehmen (die Person merkt es, weil sie abgemeldet wird). Cloudflare entschlüsselt den Verkehr auf dem Weg zum Tunnel. Auf dem Handy liegt für den Betrieb ohne Empfang eine Kopie der eigenen Daten, bis man sich abmeldet. Es gibt keinen zweiten Faktor.

## 5. Sicherung und Update

Vor der ersten Änderung des Tages entsteht `data/backups/pegel-JJJJ-MM-TT.json` (30 Tage), zusätzlich vor jedem Update. Zum Zurückholen den Container stoppen, die Datei nach `data/pegel.json` kopieren und wieder starten. `data/` gehört in den Hyper-Backup-Job, die Sicherungen enthalten alles und gehören niemandem sonst.

**Update:** «Einstellungen → Über Pegel → Nach Updates suchen». Angeboten werden nur Versionen, die auf GitHub alle Tests bestanden haben. Von Hand: `cd /volume1/docker/pegel && sudo git pull && sudo docker compose up -d --build` (nötig, wenn sich `Dockerfile` oder `docker-compose.yml` ändern).

## 6. Lokal und Technisches

Lokal: `start.bat` (Windows) oder `npm start`, dann <http://localhost:8088>.

| | |
|---|---|
| Server | `server/`, REST-API unter `/api` |
| Oberfläche | `public/`, HTML/CSS/JavaScript-Module als PWA, Rechnen in `public/js/pegel.js` |
| Daten | `data/pegel.json`, Beträge in Rappen |
| Konfiguration | `PORT` (8088), `DATA_DIR` (./data), `LOGIN_MAX_FAILS` (10), `RESTART_ON_UPDATE`, `UPDATE_ENABLED` |
| Tests | `npm test` (schnell), `npm run test:e2e` (API, Update, Browser mit Playwright), `npm run test:coverage`, `npm run privacy` |
