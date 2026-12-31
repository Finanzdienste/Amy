/*
 * Service Worker: Die App startet auch ohne Netz und zeigt die gespeicherten
 * Gespräche. Fragen gehen ohne Netz natürlich nicht.
 *
 *   Die App (SHELL)        Seite wie Code nur aus dem Vorrat dieser Fassung;
 *                          vom Netz nur, wenn der Vorrat weg ist.
 *   Andere Adressen hier   erst Netz, ohne Netz die App.
 *
 * Seite und Code kommen damit immer aus derselben Fassung, und die App geht
 * auch bei schlechtem Netz sofort auf. Bis v24 galt „erst Netz“ für jede Datei
 * einzeln: Brach das Netz mitten in einem Update weg, passten die Dateien
 * nicht zusammen, und die App blieb leer (README „Seite und Code aus einer
 * Fassung“). Anfragen an andere Adressen (Supabase, die Funktion amy-chat)
 * fasst der Service Worker nicht an.
 *
 * VERSION mit jeder neuen Fassung hochzählen, zusammen mit FASSUNG in js/app.js
 * und der Fassung oben in index.html (tests/einheit.test.mjs vergleicht alle
 * drei): Daran merkt der Browser, dass es eine neue gibt. Der neue Worker füllt
 * im Hintergrund seinen Vorrat und übernimmt, dann lädt die offene App sich neu
 * (js/app.js, darfNeuLaden). Neue Dateien gehören in SHELL.
 */

const VERSION = 'v25';
const CACHE = `fragmal-${VERSION}`;

const SHELL = [
  './',
  './index.html',
  './css/app.css',
  './js/app.js',
  './js/anhaenge.js',
  './js/artefakt.js',
  './js/aufgaben.js',
  './js/api.js',
  './js/auth.js',
  './js/config.js',
  './js/einfuehrung.js',
  './js/kosten.js',
  './js/markdown.js',
  './js/projekte.js',
  './js/schnee.js',
  './js/sprache.js',
  './js/store.js',
  './js/verlauf.js',
  './manifest.webmanifest',
  './icon.svg',
  './icon-192.png',
  './icon-512.png',
  './apple-touch-icon.png',
];

const GEHOERT_DAZU = new Set(SHELL.map((url) => new URL(url, self.location).href));
// Hier steht die Fassung drin; daran erkennt fuellen(), dass alles aus derselben Auslieferung ist
const KENNUNG = { './': `'${VERSION}'`, './index.html': `'${VERSION}'`, './js/app.js': `FASSUNG = '${VERSION.slice(1)}';` };

// Am Zwischenspeicher des Browsers vorbei: GitHub Pages gibt zehn Minuten Haltbarkeit
const frisch = (was) => fetch(new Request(was, { cache: 'reload' }));
const gut = (antwort) => antwort && antwort.ok && !antwort.redirected && antwort.type === 'basic';

/*
 * Erst alles holen und prüfen, dann ablegen: Ein Vorrat ist ganz da oder gar
 * nicht. Fehlt eine Datei oder läuft die Auslieferung noch, bleibt der alte
 * Worker, und der Browser versucht es beim nächsten Öffnen wieder. Jede Datei
 * wird gleich ganz gelesen – eine ungelesene Antwort hält ihre Verbindung fest,
 * und über HTTP/1.1 hat der Browser nur sechs je Server.
 */
async function fuellen() {
  const dateien = await Promise.all(SHELL.map(async (url) => {
    const antwort = await frisch(url);
    if (!gut(antwort)) throw new Error(`${url}: ${antwort ? antwort.status : 'keine Antwort'}`);
    return { url, art: antwort.headers.get('content-type') || '', inhalt: await antwort.arrayBuffer() };
  }));
  for (const [url, fassung] of Object.entries(KENNUNG)) {
    const text = new TextDecoder().decode(dateien.find((d) => d.url === url).inhalt);
    if (!text.includes(fassung)) throw new Error('zwei Fassungen gemischt');
  }
  const schonDa = await caches.has(CACHE);
  const cache = await caches.open(CACHE);
  try {
    await Promise.all(dateien.map((d) => cache.put(d.url, new Response(d.inhalt, { headers: { 'content-type': d.art } }))));
  } catch (fehler) {
    if (!schonDa) await caches.delete(CACHE);
    throw fehler;
  }
}

// Nie auf Verdacht öffnen: caches.open() legte einen weggeräumten Vorrat leer wieder an
const imVorrat = (was) => caches.has(CACHE)
  .then((da) => (da ? caches.open(CACHE).then((c) => c.match(was, { ignoreSearch: true })) : undefined));

self.addEventListener('install', (e) => {
  e.waitUntil(fuellen().then(() => {
    // Hat der alte Worker in dem Moment noch zu tun, überhört Chrome die Bitte manchmal und lässt den neuen fünf Minuten
    // warten (31.12.2026 gemessen: bei 6 von 30 Updates). Darum gleich noch einmal; wer schon übernommen hat, merkt nichts.
    setTimeout(() => self.skipWaiting(), 2000);
    return self.skipWaiting();
  }));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(
    caches.keys()
      // Nur die eigenen alten Vorräte: Unter finanzdienste.github.io liegen
      // auch die der anderen Apps (Boxenstopp …), die bleiben.
      .then((namen) => Promise.all(namen.filter((n) => n.startsWith('fragmal-') && n !== CACHE).map((n) => caches.delete(n))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (e) => {
  const anfrage = e.request;
  if (anfrage.method !== 'GET') return;
  const url = new URL(anfrage.url);
  if (url.origin !== self.location.origin || !url.pathname.startsWith(new URL('./', self.location).pathname)) return;

  const seite = anfrage.mode === 'navigate';
  const stueck = url.origin + url.pathname;

  // Bei einem Seitenaufruf ist gleich, was hinter ? steht; wer eine Datei mit ? holt, will sie frisch
  if (GEHOERT_DAZU.has(stueck) && (seite || !url.search)) {
    e.respondWith(imVorrat(stueck).then((da) => da || frisch(anfrage).then((antwort) => {
      // Fehlt die Seite, ist der Vorrat weg (der Browser brauchte Platz) oder leer wieder da: neu füllen
      if (seite && gut(antwort)) e.waitUntil(fuellen().catch(() => null));
      return antwort;
    })));
    return;
  }
  if (seite) e.respondWith(fetch(anfrage).catch(() => imVorrat('./index.html').then((da) => da || Response.error())));
});
