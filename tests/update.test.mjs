/*
 * Eine neue Fassung kommt auf Geräte, die schon eine haben – mit echtem Service Worker (Fassung 25, 31.12.2026).
 *
 * Damit eine Mischung auffällt, heißt in jeder Probefassung zweierlei anders: das Gerüst der App in der Seite und im
 * Code, und eine Funktion zwischen zwei Modulen. Ein frischer Browser zeigt solche Fehler nie; es braucht einen, der
 * schon eine Fassung hat. Ohne Anmeldung – was dabei mit Gesprächen passiert, prüft tests/app.test.mjs.
 *
 * Der Browser startet ohne Weg nach draußen (host-resolver-rules).
 */
import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { chromium } from 'playwright';
import { starteStatisch } from './statisch.mjs';

const lies = (datei) => readFileSync(new URL(`../${datei}`, import.meta.url), 'utf8');
const JETZT = Number(lies('sw.js').match(/const VERSION = 'v(\d+)'/)[1]);
const KONFIG = { supabaseUrl: 'http://127.0.0.1:9', publishableKey: 'sb_publishable_test', funktionUrl: 'http://127.0.0.1:9' };

// Der Worker bis Fassung 24: jede Datei für sich erst vom Netz, und was kommt, gleich in den Vorrat
const ALTER_WORKER = (n) => `const CACHE = 'fragmal-v${n}';
const SHELL = ${lies('sw.js').match(/const SHELL = (\[[\s\S]*?\]);/)[1]};
self.addEventListener('install', (e) => { e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())); });
self.addEventListener('activate', (e) => { e.waitUntil(self.clients.claim()); });
self.addEventListener('fetch', (e) => {
  if (e.request.method !== 'GET' || new URL(e.request.url).origin !== self.location.origin) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    try { const r = await fetch(e.request); if (r.ok) cache.put(e.request, r.clone()); return r; } catch { return (await cache.match(e.request, { ignoreSearch: true })) || Response.error(); }
  })());
});`;

/* Was sich in einer Probefassung ändert, je Datei */
const PROBE = {
  '/sw.js': (n) => (t) => t.replaceAll(`'v${JETZT}'`, `'v${n}'`),
  '/index.html': (n) => (t) => t.replaceAll(`'v${JETZT}'`, `'v${n}'`).replace('id="app"', `id="app-${n}"`),
  '/js/app.js': (n) => (t) => t.replace(`FASSUNG = '${JETZT}';`, `FASSUNG = '${n}';`).replace("getElementById('app')", `getElementById('app-${n}')`).replaceAll('fassungSetzen', `fassungSetzen${n}`),
  '/js/api.js': (n) => (t) => t.replace('export function fassungSetzen(', `export function fassungSetzen${n}(`),
};

let browser;
let server;
const lage = {};
const ersatz = new Map();
beforeEach(async () => {
  for (const [datei, wie] of Object.entries(PROBE)) if (datei !== '/index.html') assert.notEqual(wie(1)(lies(datei.slice(1))), lies(datei.slice(1)), `${datei}: passt der Test noch zur App?`);
  ersatz.clear();
  Object.assign(lage, { netz: null, haltbar: 0 });
  server = await starteStatisch({ konfig: KONFIG, ersatz, lage });
  browser = await chromium.launch({ args: ['--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE 127.0.0.1'] });
});
// Auch nach einem roten Test aufräumen: Ein offener Server hielte sonst den ganzen Lauf fest
afterEach(async () => { await browser?.close(); await server?.schliessen(); });

/* nur: Nur diese Dateien kommen an. altBauart: Worker und Seite wie bis Fassung 24. */
function liefere(n, { nur = Object.keys(PROBE), altBauart = false } = {}) {
  for (const datei of nur) {
    if (n === JETZT) ersatz.delete(datei);
    else ersatz.set(datei, PROBE[datei](n));
  }
  if (!altBauart) return;
  ersatz.set('/sw.js', () => ALTER_WORKER(n));
  ersatz.set('/index.html', (t) => PROBE['/index.html'](n)(t).replace(/<script>\n\/\*\n \* Seite und Code immer aus derselben Fassung[\s\S]*?<\/script>\n/, ''));
}
const geruest = (n) => (n === JETZT ? 'app' : `app-${n}`);

async function geraet() {
  const k = await browser.newContext({ viewport: { width: 412, height: 860 } });
  await k.addInitScript(() => { try { localStorage.setItem('fragmal.begruesst', '1'); } catch { /* fremde Seite */ } });
  return k;
}
const vorraete = (s) => s.evaluate(async () => (await caches.keys()).sort());

/* Wartet, bis genau dieser Vorrat der App da und voll ist und ein Worker die Seite hat (sie darf sich dabei neu laden). */
async function eingerichtet(s, n) {
  for (let i = 0; i < 300; i++) {
    const da = await s.evaluate(async (name) => Boolean(navigator.serviceWorker.controller)
      && (await caches.keys()).filter((k) => k.startsWith('fragmal-')).join() === name
      && (await (await caches.open(name)).keys()).length > 20, `fragmal-v${n}`).catch(() => false);
    if (da) return;
    await s.waitForTimeout(100);
  }
  assert.fail(`Fassung ${n} richtet sich nicht ein: ${await vorraete(s).catch(() => '?')}`);
}

/* Wartet, bis diese Fassung eine halbe Sekunde lang ihre Anmeldeseite zeigt. Gleich beim ersten Mal wäre zu früh: Ein
 * Neuladen kann noch unterwegs sein. */
const steht = (s, n, zeit = 15000) => s.waitForFunction((id) => {
  if (!document.querySelector(`#${id} #anmeldeform`)) { window.__seit = 0; return false; }
  window.__seit ||= performance.now();
  return performance.now() - window.__seit > 500;
}, geruest(n), { timeout: zeit });

/* Öffnet die App und schreibt mit, welche Fassungen ihre Anmeldeseite gezeigt haben. */
async function oeffne(k, n) {
  const s = await k.newPage();
  const fehler = [];
  s.on('pageerror', (e) => fehler.push(String(e)));
  let starts = 0;
  s.on('framenavigated', (f) => { if (f === s.mainFrame()) starts += 1; });
  await s.addInitScript(() => {
    const uhr = setInterval(() => {
      const da = document.querySelector('#anmeldeform')?.closest('[id^=app]')?.id;
      if (!da) return;
      const liste = JSON.parse(sessionStorage.getItem('probe') || '[]');
      if (liste.at(-1) !== da) sessionStorage.setItem('probe', JSON.stringify([...liste, da]));
    }, 10);
    addEventListener('pagehide', () => clearInterval(uhr));
  });
  await s.goto(`${server.url}/`);
  await steht(s, n).catch(() => {}); // kommt sie nicht, sagt es „gesehen“
  return { s, fehler, gesehen: await s.evaluate(() => JSON.parse(sessionStorage.getItem('probe') || '[]')), starts: () => starts };
}

test('Andere Apps unter derselben Adresse behalten ihren Vorrat; weg kommt nur der eigene alte', async () => {
  const k = await geraet();
  const s = await k.newPage();
  await s.goto(`${server.url}/manifest.webmanifest`); // irgendeine Datei derselben Adresse: Hier geht es nur um den Worker
  await s.evaluate(async () => {
    for (const name of ['boxenstopp-v121', 'tutto-t8', 'saga-s9', 'fragmal-v1']) await (await caches.open(name)).put('/probe', new Response(name));
    const r = await navigator.serviceWorker.register('/sw.js');
    const w = r.installing || r.waiting || r.active;
    await new Promise((ok, nein) => {
      const sieh = () => { if (w.state === 'activated') ok(); if (w.state === 'redundant') nein(new Error('eingerichtet hat er sich nicht')); };
      w.addEventListener('statechange', sieh);
      sieh();
    });
  });
  assert.deepEqual(await vorraete(s), ['boxenstopp-v121', `fragmal-v${JETZT}`, 'saga-s9', 'tutto-t8']);
  assert.equal(await s.evaluate(async () => (await (await caches.open('saga-s9')).match('/probe')).text()), 'saga-s9', 'mit allem, was drin war');
});

test('Bricht das Netz mitten in einem Update weg, läuft die vorige Fassung ganz – nie neue und alte Dateien gemischt', async () => {
  // Tobi, 31.12.2026: „Ja“ auf „Frag mal hat diesen Fehler auch. … Soll ich das in Frag mal auch beheben?“
  for (const n of [1, 2, 3, 6]) {
    liefere(JETZT);
    lage.netz = null;
    const k = await geraet();
    const a = await oeffne(k, JETZT);
    await eingerichtet(a.s, JETZT);
    await a.s.close();
    liefere(JETZT + 1);
    let anfragen = 0;
    lage.netz = () => anfragen++ < n; // so viele Dateien kommen noch durch, danach nichts mehr
    for (const mal of ['gleich', 'danach ohne Netz']) {
      const b = await oeffne(k, JETZT);
      assert.deepEqual([b.gesehen, b.fehler], [['app'], []], `Netz weg nach ${n} Dateien, ${mal}`);
      await b.s.close();
    }
    lage.netz = null;
    const c = await oeffne(k, JETZT + 1);
    assert.deepEqual([c.gesehen.at(-1), c.fehler], [`app-${JETZT + 1}`, []], 'mit Netz kommt die neue');
    await k.close();
  }
});

test('Neue Fassung beim Öffnen: von selbst, nie gemischt, nicht beim Tippen; halb ausgeliefert, weggeräumt, ohne Netz', async () => {
  // Ein Gerät mit einem Worker bis Fassung 24
  liefere(JETZT - 1, { altBauart: true });
  const k = await geraet();
  const a = await oeffne(k, JETZT - 1);
  await eingerichtet(a.s, JETZT - 1);
  await a.s.close();
  liefere(JETZT);
  const b = await oeffne(k, JETZT);
  assert.deepEqual([b.gesehen, b.fehler], [['app'], []], 'von einem Worker bis Fassung 24');
  await eingerichtet(b.s, JETZT);
  await b.s.close();

  // Von dieser Fassung auf die nächste, mit Haltbarkeit wie bei GitHub Pages
  lage.haltbar = 600;
  liefere(JETZT + 1);
  const c = await oeffne(k, JETZT + 1);
  assert.deepEqual(c.fehler, []);
  assert.ok([`app-${JETZT + 1}`, `app,app-${JETZT + 1}`].includes(c.gesehen.join()), `erst höchstens die alte, dann die neue: ${c.gesehen}`);
  assert.ok(c.starts() <= 2, `lädt höchstens einmal neu (${c.starts()} Starts)`);
  await eingerichtet(c.s, JETZT + 1);

  // Beim Tippen lädt nichts neu, erst danach
  await c.s.fill('input[name=email]', 'halb getippt');
  liefere(JETZT + 2);
  await c.s.evaluate(() => navigator.serviceWorker.getRegistration().then((r) => r.update()));
  await eingerichtet(c.s, JETZT + 2);
  await c.s.waitForTimeout(700);
  assert.equal(await c.s.inputValue('input[name=email]'), 'halb getippt');
  await c.s.fill('input[name=email]', '');
  await c.s.evaluate(() => document.dispatchEvent(new Event('visibilitychange')));
  await steht(c.s, JETZT + 2);
  assert.deepEqual(c.fehler, []);
  await c.s.close();

  // Halb ausgeliefert (der Code ist noch der alte, dann: eine neue Datei fehlt noch): Es bleibt bei der ganzen
  liefere(JETZT + 3, { nur: ['/sw.js', '/index.html'] });
  const d = await oeffne(k, JETZT + 2);
  // Fragt, bis der Browser diese Auslieferung geholt hat: Er sieht kurz nach dem Öffnen auch von selbst nach, und
  // solange das läuft, holt update() nichts Neues. Dann wartet es das Einrichten ab.
  const siehNach = async () => {
    let geholt = 0;
    const sw = ersatz.get('/sw.js');
    ersatz.set('/sw.js', (t) => { geholt += 1; return sw(t); });
    for (let i = 0; i < 100 && !geholt; i++) {
      await d.s.evaluate(() => navigator.serviceWorker.getRegistration().then((r) => r.update()).catch(() => {}));
      await d.s.waitForTimeout(100);
    }
    assert.ok(geholt, 'nachgesehen hat er');
    await d.s.waitForFunction(() => navigator.serviceWorker.getRegistration().then((r) => !r.installing));
    await d.s.waitForTimeout(500);
    return [d.gesehen, d.fehler, await vorraete(d.s)];
  };
  assert.deepEqual(await siehNach(), [[`app-${JETZT + 2}`], [], [`fragmal-v${JETZT + 2}`]], 'halb ausgeliefert ändert nichts');
  liefere(JETZT + 4);
  ersatz.set('/sw.js', (t) => PROBE['/sw.js'](JETZT + 4)(t).replace("  './js/app.js',\n", "  './js/app.js',\n  './js/noch-nicht-da.js',\n"));
  assert.deepEqual(await siehNach(), [[`app-${JETZT + 2}`], [], [`fragmal-v${JETZT + 2}`]], 'eine Datei, die noch fehlt, auch nicht');

  // Der Browser räumt den Vorrat weg: Der nächste Aufruf füllt ihn wieder. Danach geht es ohne Netz.
  liefere(JETZT + 2);
  await d.s.evaluate(async () => { for (const n of await caches.keys()) await caches.delete(n); });
  await d.s.reload();
  await eingerichtet(d.s, JETZT + 2);
  await d.s.close();
  lage.netz = () => false;
  const e = await oeffne(k, JETZT + 2);
  assert.deepEqual([e.gesehen, e.fehler], [[`app-${JETZT + 2}`], []], 'ohne Netz');
});

test('Eine Fassung, die nicht anläuft, wird von der nächsten von selbst abgelöst', async () => {
  ersatz.set('/js/app.js', (t) => `throw new Error('probe: läuft nicht an');\n${t}`);
  const k = await geraet();
  const s = await k.newPage();
  await s.goto(`${server.url}/`);
  // Ohne App meldet sich auch kein Worker an – das Gerät hatte schon einen
  await s.evaluate(() => navigator.serviceWorker.register('/sw.js'));
  await eingerichtet(s, JETZT);
  await s.reload();
  await s.waitForTimeout(300);
  assert.equal(await s.evaluate(() => window.SEITE.laeuft), false);
  await s.close();
  liefere(JETZT + 1);
  const a = await oeffne(k, JETZT + 1);
  assert.deepEqual([a.gesehen, a.fehler.filter((x) => !/läuft nicht an/.test(x))], [[`app-${JETZT + 1}`], []]);
});
