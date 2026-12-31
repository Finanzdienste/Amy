/*
 * Schickt ein Gespräch an die Funktion amy-chat und liest die Antwort mit,
 * während sie entsteht.
 *
 * Die Funktion antwortet mit Server-Sent Events. Jedes Ereignis ist eine
 * Zeile „data: {…}“ mit einem dieser Typen:
 *
 *   denkt    Claude denkt nach (es kommt noch kein Text)
 *   text     ein Stück Antworttext
 *   fertig   die vollständige Antwort, so wie die API sie zurückgibt
 *   fehler   etwas ist schiefgegangen
 */

import { KONFIG } from './config.js';

/* Zerlegt den bisher angekommenen Text in fertige Ereignisse. Was noch nicht
 * vollständig da ist, bleibt als Rest für das nächste Stück. */
export function zerlegeSSE(puffer) {
  const ereignisse = [];
  let rest = puffer.replace(/\r\n/g, '\n');
  let ende;
  while ((ende = rest.indexOf('\n\n')) !== -1) {
    const block = rest.slice(0, ende);
    rest = rest.slice(ende + 2);
    const daten = block
      .split('\n')
      .filter((z) => z.startsWith('data:'))
      .map((z) => z.slice(5).replace(/^ /, ''))
      .join('\n');
    if (!daten) continue;
    try {
      ereignisse.push(JSON.parse(daten));
    } catch {
      // Kaputte Zeile überspringen, der Rest kann trotzdem stimmen.
    }
  }
  return { ereignisse, rest };
}

export class Abbruch extends Error {}

/* Die Fassung der App geht mit jeder Anfrage mit, damit das Protokoll der
 * Funktion zeigt, ob ein Gerät noch eine alte Fassung benutzt. */
let fassung = '';
export function fassungSetzen(f) {
  fassung = String(f);
}

/* Meldet der Funktion, was auf dem Gerät passiert ist (Abbruch, Fehler, App
 * verlassen) – nie Inhalte, nur ein kurzer technischer Text. keepalive: geht
 * auch noch raus, wenn die App gerade in den Hintergrund wechselt. */
export async function protokollSenden({ token, lauf, ereignis, detail, modell, aufwand }) {
  const antwort = await fetch(KONFIG.funktionUrl, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      apikey: KONFIG.publishableKey,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ art: 'protokoll', fassung, lauf, ereignis, detail, modell, aufwand }),
    keepalive: true,
  });
  if (!antwort.ok) throw new Error(`Fehler ${antwort.status}`);
}

export async function frage({ token, kontext, nachrichten, container, signal, beiEreignis }) {
  let antwort;
  try {
    antwort = await fetch(KONFIG.funktionUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        apikey: KONFIG.publishableKey,
        'Content-Type': 'application/json',
      },
      // Endet das Gespräch mit einer angefangenen Antwort (Pause im
      // Hintergrund), macht Claude dort weiter.
      body: JSON.stringify({
        kontext, nachrichten, fassung, ...(container ? { container } : {}),
        ...(nachrichten.at(-1)?.role === 'assistant' ? { fortsetzen: true } : {}),
      }),
      signal,
    });
  } catch (fehler) {
    if (signal?.aborted) throw new Abbruch('abgebrochen');
    throw new Error('Keine Verbindung. Bist du online?');
  }

  if (!antwort.ok) {
    let text = `Der Server antwortet mit Fehler ${antwort.status}.`;
    try {
      const daten = await antwort.json();
      text = daten.fehler || daten.msg || daten.message || text;
    } catch {
      // kein JSON, dann bleibt die allgemeine Meldung
    }
    const fehler = new Error(text);
    fehler.status = antwort.status;
    throw fehler;
  }

  // Ältere Funktion bei viel Aufwand: gleich ein Auftrag im Hintergrund,
  // { hintergrund: Nummer } statt eines Stroms.
  if ((antwort.headers.get('content-type') || '').includes('application/json')) {
    return await antwort.json();
  }

  const leser = antwort.body.getReader();
  const dekodierer = new TextDecoder();
  let puffer = '';
  let fertig = null;
  try {
    for (;;) {
      const { value, done } = await leser.read();
      if (done) break;
      puffer += dekodierer.decode(value, { stream: true });
      const { ereignisse, rest } = zerlegeSSE(puffer);
      puffer = rest;
      for (const e of ereignisse) {
        if (e.t === 'fehler') throw new Error(e.text || 'Unbekannter Fehler.');
        if (e.t === 'fertig') fertig = e;
        // Zu lang für live: Die Funktion hat die Frage in den Hintergrund gegeben
        else if (e.t === 'hintergrund') fertig = { hintergrund: e.stapel, nachrichten: e.nachrichten || [] };
        else beiEreignis?.(e);
      }
    }
  } catch (fehler) {
    if (signal?.aborted) throw new Abbruch('abgebrochen');
    if (fehler instanceof TypeError) {
      throw new Error('Die Verbindung ist mitten in der Antwort abgerissen.');
    }
    throw fehler;
  }
  if (!fertig) throw new Error('Die Verbindung ist mitten in der Antwort abgerissen.');
  return fertig;
}

/* Wie weit ein Auftrag im Hintergrund ist: { status: 'laeuft' }, 'fertig'
 * oder 'weiter' (mit allem wie „fertig“ im Antwortstrom) oder 'fehler'.
 * Mit art 'hintergrund-abbrechen' wird er abgebrochen. Ohne Netz wirft es. */
export async function hintergrundAbfragen({ token, stapel, art = 'hintergrund', signal }) {
  let antwort;
  try {
    antwort = await fetch(KONFIG.funktionUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        apikey: KONFIG.publishableKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ art, stapel, fassung }),
      signal,
    });
  } catch {
    if (signal?.aborted) throw new Abbruch('abgebrochen');
    throw new Error('Keine Verbindung.');
  }
  const daten = await antwort.json().catch(() => ({}));
  if (!antwort.ok) {
    const fehler = new Error(daten.fehler || `Fehler ${antwort.status}`);
    fehler.status = antwort.status;
    throw fehler;
  }
  return daten;
}

/* Wie viel vom monatlichen API-Guthaben diese App schon verbraucht hat (alle
 * Geräte zusammen, von der Funktion mitgezählt). { verfuegbar: false }, wenn
 * etwas hakt – mit `netz: true`, wenn die Funktion gar nicht zu erreichen war.
 *
 * Die Abfrage ist zugleich das Lebenszeichen der App (die Funktion merkt sich
 * die Zeit, README „wann die App benutzt wird“). `nachtrag`: Zeiten, zu denen
 * die App ohne Netz offen war. Sind sie gespeichert, steht in der Antwort
 * `nachgetragen` (eine Zahl). */
export async function verbrauchHolen({ token, nachtrag = [] }) {
  try {
    const antwort = await fetch(KONFIG.funktionUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        apikey: KONFIG.publishableKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ art: 'verbrauch', ...(nachtrag.length ? { nachtrag } : {}) }),
    });
    if (!antwort.ok) return { verfuegbar: false };
    return await antwort.json();
  } catch {
    return { verfuegbar: false, netz: true };
  }
}

/* Claudes Gedächtnis: { erinnerungen: [{ id, text, zeit }] }. Mit
 * art 'gedaechtnis-vergessen' und id wird eine vergessen, ohne id alle. */
export async function gedaechtnis({ token, art = 'gedaechtnis', id } = {}) {
  const antwort = await fetch(KONFIG.funktionUrl, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      apikey: KONFIG.publishableKey,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ art, ...(id === undefined ? {} : { id }) }),
  });
  const daten = await antwort.json().catch(() => ({}));
  if (!antwort.ok) throw new Error(daten.fehler || `Fehler ${antwort.status}`);
  return daten.erinnerungen || [];
}

/* Agenten (Bereich Code) und geplante Aufgaben: { art: 'aufgabe-…' | 'plan-…', … }.
 * Ohne Netz kommt ein Fehler mit ohneNetz = true. spaeter = true heißt: Ob die
 * Anfrage durchging, ist offen – die Funktion sagt es selbst, oder es kam gar
 * keine Antwort von ihr (etwa 504 vom Server davor). */
export async function aufgabenAnfrage({ token, ...daten }) {
  let antwort;
  try {
    antwort = await fetch(KONFIG.funktionUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        apikey: KONFIG.publishableKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ fassung, ...daten }),
    });
  } catch {
    throw Object.assign(new Error('Dafür braucht es Netz.'), { ohneNetz: true });
  }
  const d = await antwort.json().catch(() => ({}));
  if (!antwort.ok) {
    throw Object.assign(new Error(d.fehler || `Fehler ${antwort.status}`), {
      status: antwort.status, spaeter: d.spaeter === true || (antwort.status >= 500 && !d.fehler),
    });
  }
  return d;
}

/* Lädt eine Datei zum Auswerten bei Anthropic hoch (über die Funktion) und
 * gibt ihre file_id zurück. */
export async function dateiHochladen({ token, name, medienTyp, daten }) {
  let antwort;
  try {
    antwort = await fetch(KONFIG.funktionUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        apikey: KONFIG.publishableKey,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ art: 'datei-hochladen', name, medienTyp, daten }),
    });
  } catch {
    throw new Error('Zum Hochladen braucht es Netz.');
  }
  const d = await antwort.json().catch(() => ({}));
  if (!antwort.ok || !d.file_id) throw new Error(d.fehler || `Fehler ${antwort.status}`);
  return d.file_id;
}

/* Der sichtbare Text einer gespeicherten Antwort. Denkschritte und andere
 * Blöcke bleiben unsichtbar, gehen aber beim nächsten Mal unverändert mit. */
export function textAus(inhalt) {
  if (typeof inhalt === 'string') return inhalt;
  if (!Array.isArray(inhalt)) return '';
  return inhalt.filter((b) => b?.type === 'text').map((b) => b.text).join('');
}
