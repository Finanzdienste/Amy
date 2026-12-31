/*
 * Die Oberfläche: Anmeldung, Gesprächsliste, Gespräch, Einstellungen.
 *
 * Ablauf einer Frage: Die Nachricht kommt ins Gespräch und wird gespeichert,
 * dann geht das ganze Gespräch an die Funktion amy-chat. Die Antwort
 * erscheint, während sie entsteht. Ist sie fertig, kommt sie so ins
 * Gespräch, wie die API sie zurückgibt, mit allen Blöcken. Frühere
 * Nachrichten werden nie verändert; das Gespräch wächst nur hinten.
 */

import { anmelden, abmelden, gueltigesToken, sitzung } from './auth.js';
import { Abbruch, aufgabenAnfrage, dateiHochladen, fassungSetzen, frage, gedaechtnis, hintergrundAbfragen, protokollSenden, textAus, verbrauchHolen } from './api.js';
import { markdownZuHtml, maskiere } from './markdown.js';
import { alsDollar, kostenUSD } from './kosten.js';
import { AnhangFehler, DATEN_ENDUNGEN, GRENZEN, anhaengeAus, anhangLesen, datenUrl, endungAus, inhaltMit, projektDateiLesen } from './anhaenge.js';
import { neuesProjekt, projektHtml, projektKontext, uebersichtHtml } from './projekte.js';
import { neueVariante, variantenAn, wechsleVariante } from './verlauf.js';
import { artefakteIn, dateiVon, inhaltHtml, karteHtml, versionenVon, ARTEN } from './artefakt.js';
import { schnee, schneeZeit, wenigerBewegung } from './schnee.js';
import { hoere, kannHoeren, kannSprechen, schweige, sprich, sprechenFreischalten } from './sprache.js';
import { aufgabeSeiteHtml, aufgabenListeHtml, codeSeiteHtml, planFormHtml, plaeneSeiteHtml } from './aufgaben.js';
import * as speicher from './store.js';
import {
  istInstalliert, istIOS, seitenNachAnmeldung, seitenVorAnmeldung, zeigeEinfuehrung,
} from './einfuehrung.js';

// Zusammen mit VERSION in sw.js und der Fassung oben in index.html hochzählen (tests/einheit.test.mjs prüft das)
export const FASSUNG = '26';
fassungSetzen(FASSUNG);

const BEGRUESST = 'fragmal.begruesst';

/* Wählbar in den Einstellungen. Die Funktion amy-chat prüft dieselbe Liste. */
/* Die Modelle wie bei Claude: vier aktuelle, darunter „Weitere Modelle“.
 * „claude-opus-5-5-allein“ aus der Zeit, als der Advisor fest dabei war, ist
 * einfach Opus 5.5. Den Advisor gibt es jetzt als Schalter im Modellmenü. */
const MODELLE = {
  'claude-opus-5-5': { kurz: 'Opus 5.5', zeile: 'Für komplexe Arbeit und alltägliche Aufgaben' },
  'claude-fable-5-2': { kurz: 'Fable 5.2', zeile: 'Für deine schwierigsten Herausforderungen' },
  'claude-sonnet-5-5': { kurz: 'Sonnet 5.5', zeile: 'Am effizientesten für einfachere Aufgaben' },
  'claude-haiku-5-5': { kurz: 'Haiku 5.5', zeile: 'Am schnellsten für schnelle Antworten' },
  'claude-opus-5': { kurz: 'Opus 5', zeile: 'Das Opus vor Opus 5.5', aelter: true },
  'claude-sonnet-5': { kurz: 'Sonnet 5', zeile: 'Das Sonnet vor Sonnet 5.5', aelter: true },
  'claude-opus-4-8': { kurz: 'Opus 4.8', zeile: 'Ein älteres Opus', aelter: true },
};
const ALTE_NAMEN = { 'claude-opus-5-5-allein': 'claude-opus-5-5' };
/* Diese Modelle dürfen Fable 5.2 um Rat fragen (Advisor). Fable selbst
 * bräuchte keinen, und Haiku und die älteren nehmen ihn nicht. */
const MIT_ADVISOR = new Set(['claude-opus-5-5', 'claude-sonnet-5-5']);
const modellAus = (k) => (MODELLE[ALTE_NAMEN[k] || k] ? ALTE_NAMEN[k] || k : null);
const AUFWAENDE = {
  low: { name: 'Niedrig', text: 'Schnelle, kurze Antworten mit wenig Nachdenken.' },
  medium: { name: 'Mittel (empfohlen)', text: 'Für die meisten Gespräche genau richtig.' },
  high: { name: 'Hoch', text: 'Denkt gründlicher nach, dauert etwas länger.' },
  xhigh: { name: 'Sehr hoch', text: 'Für schwierige Aufgaben. Dauert es länger als 2 Minuten, geht es im Hintergrund weiter.' },
  max: { name: 'Maximal', text: 'So gründlich wie möglich. Dauert es länger als 2 Minuten, geht es im Hintergrund weiter.' },
};
/* Jede Antwort läuft erst live. Braucht sie länger als 2 Minuten, gibt die
 * Funktion sie in den Hintergrund (Supabase bricht sonst nach 150 Sekunden
 * ab), und die App fragt alle paar Sekunden nach. Mit so viel Aufwand gibt es
 * kein Ultracode, damit dieser Umstieg immer geht. */
const HINTERGRUND = new Set(['xhigh', 'max']);
const HINTERGRUND_TAKT = Number(globalThis.HINTERGRUND_TAKT_MS) || 10_000;
const VORGABE = { modell: 'claude-opus-5-5', aufwand: 'medium' };

/* Was neu ist: einmal je Konto und Gerät als kleines Fenster nach dem Öffnen.
 * Für die nächste Neuigkeit Kennung und Text ändern. Wer die Einführung
 * gerade erst sieht, bekommt das Fenster nicht. */
/* Neuigkeiten, älteste zuerst. Wer die App vorher schon benutzt hat, sieht
 * beim nächsten Öffnen alle, die er noch nicht kennt, in einem Fenster. */
const NEUIGKEITEN = [{
  kennung: 'nutzung-1',
  titel: 'Gut zu wissen: Tobi sieht die Uhrzeiten',
  html: `
    <p>Tobi hat eine Übersicht, welche seiner Apps wann benutzt werden. Darin sieht er ab jetzt auch,
      <strong>zu welchen Uhrzeiten</strong> du Frag mal öffnest und etwas fragst.</p>
    <p>Was du fragst und was Claude antwortet, sieht er <strong>nicht</strong> – nur die Uhrzeit.
      Das steht auch unter „Über mich &amp; Einstellungen“.</p>`,
}, {
  kennung: 'hintergrund-1',
  titel: 'Neu: Keine Abbrüche mehr bei viel Aufwand',
  html: `
    <p>Bei langen Aufgaben mit Aufwand <strong>„Sehr hoch“</strong> oder <strong>„Maximal“</strong>
      ist die Verbindung bisher manchmal mitten in der Antwort abgebrochen. Das ist behoben.</p>
    <p>Diese Antworten laufen jetzt <strong>im Hintergrund</strong>: Statt „schreibt …“ steht da
      „arbeitet im Hintergrund“, und nach ein paar Minuten kommt die ganze Antwort auf einmal.
      Du kannst die App solange schließen – beim nächsten Öffnen ist sie da.</p>
    <p>Bei „Niedrig“ bis „Hoch“ bleibt alles wie gewohnt.</p>`,
}, {
  kennung: 'live-zuerst-1',
  titel: 'Neu: Erst live, dann im Hintergrund',
  html: `
    <p>Jede Antwort kommt jetzt wieder <strong>live</strong>, Wort für Wort – auch bei
      „Sehr hoch“ und „Maximal“. Einfache Fragen sind so schnell beantwortet.</p>
    <p>Braucht Claude länger als <strong>2 Minuten</strong>, geht es von selbst im Hintergrund weiter:
      Da steht dann „arbeitet im Hintergrund“, und die ganze Antwort kommt nach ein paar Minuten
      auf einmal. Du kannst die App solange schließen.</p>`,
}];
NEUIGKEITEN.push({
  kennung: 'wie-claude-1',
  titel: 'Neu: Frag mal sieht jetzt aus wie die Claude-App',
  html: `
    <p>Unten sind jetzt <strong>Chats, Projekte und Artefakte</strong>, wie in der Claude-App.
      Unter „Artefakte“ findest du alles wieder, was Claude für dich gebaut oder geschrieben hat.</p>
    <p>Oben rechts auf der Startseite: <strong>Suche</strong> und der <strong>Geist</strong> für einen
      Inkognito-Chat – der wird nicht gespeichert, und Claude merkt sich nichts daraus.</p>
    <p>Im Eingabefeld kannst du mit dem <strong>Mikrofon</strong> diktieren. Der runde Knopf rechts
      startet den <strong>Sprachmodus</strong>: Du sprichst, Claude antwortet laut.</p>
    <p>Und im Modellmenü gibt es den <strong>Advisor</strong>: Opus 5.5 oder Sonnet 5.5 fragen dann bei
      schwierigen Stellen Fable 5.2 um Rat.</p>`,
});
NEUIGKEITEN.push({
  kennung: 'code-1',
  titel: 'Neu: Claude erledigt Aufgaben für dich',
  html: `
    <p>Unten gibt es jetzt den Bereich <strong>„Code“</strong>, wie in der Claude-App. Dort gibst du Claude
      eine Aufgabe, und Claude arbeitet <strong>selbstständig</strong> daran – mit eigenem Computer, Dateien
      und Internet, so lange es braucht. Du kannst die App solange schließen.</p>
    <p>Zum Beispiel: „Vergleiche die Zugverbindungen nach Wien und mach mir eine Tabelle“. Was Claude dabei
      erstellt, kannst du am Ende herunterladen.</p>
    <p>Über die <strong>drei Punkte</strong> oben rechts findest du <strong>Geplante Aufgaben</strong>: Claude
      erledigt dann etwas zu festen Zeiten von selbst, etwa jeden Morgen.</p>
    <p class="klein">Eine Aufgabe kostet etwas mehr als eine Frage im Chat und höchstens 5 $.</p>`,
});
const NEUIGKEIT = NEUIGKEITEN.at(-1);

const app = document.getElementById('app');
const grob = matchMedia('(pointer: coarse)').matches;

const zustand = {
  gespraeche: [],
  aktuell: null, // offenes Gespräch; null heißt: neues, noch leeres
  laeufe: new Map(), // Gespräch-ID → { ctrl, text, denkt }, solange eine Antwort entsteht
  hinweis: null, // { id, text, nochmal }
  ueberMich: '',
  anhaenge: [], // Fotos und PDFs für die nächste Nachricht (anhaenge.js)
  suche: '', // Suchtext in der Seitenleiste
  umbenennen: null, // Gespräch-ID, deren Titel gerade bearbeitet wird
  bearbeite: null, // Index der Frage, die gerade bearbeitet wird
  artefakt: null, // { index, nr } des offenen Artefakts
  projekte: [], // projekte.js
  // null = Gespräch, 'projekte' = Übersicht, { projekt: id } = ein Projekt,
  // 'artefakte' = alle Artefakte, 'suche' = Chats durchsuchen
  ansicht: null,
  gedaechtnisAn: true, // Claudes Gedächtnis benutzen
  erinnerungen: null, // [{ id, text, zeit }] aus der Funktion; null = noch nicht geladen
  inkognito: false, // das nächste neue Gespräch wird nicht gespeichert (Geist oben rechts)
  advisor: false, // Advisor-Schalter im Modellmenü
  schnee: true, // Schnee auf der Startseite (nur im Winter)
  name: '', // wie Claude dich nennt (Begrüßung)
  projektSortierung: 'zuletzt', // oder 'name'
  artefaktSuche: '',
  // Bereich Code (aufgaben.js): Liste, Stand je Aufgabe, Ansicht der Liste,
  // geplante Aufgaben; wartend = Aufgaben, die auf Netz warten
  aufgaben: null,
  aufgabenFehler: '',
  aufgabeStand: new Map(),
  codeFilter: 'alle',
  codeGruppe: 'datum',
  plaene: null,
  plaeneFehler: '',
  wartend: [],
};

const $ = (sel) => app.querySelector(sel);

function nutzerId() {
  return sitzung()?.nutzer?.id;
}

function heute() {
  return new Date().toLocaleDateString('de-DE', {
    weekday: 'long', day: 'numeric', month: 'long', year: 'numeric',
  });
}

function titelAus(text, anhaenge = []) {
  const eine = text.replace(/\s+/g, ' ').trim() || anhaenge.map((a) => a.name).join(', ');
  return eine.length > 48 ? `${eine.slice(0, 46).trimEnd()} …` : eine;
}

function neueId() {
  return crypto.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`;
}

/* ---------- Anmeldung ---------- */

function schonBegruesst() {
  try {
    return localStorage.getItem(BEGRUESST) === '1';
  } catch {
    return false;
  }
}

/* Beim allerersten Öffnen auf diesem Gerät: erst die Begrüßung, dann die
 * Anmeldung. */
async function zeigeStart() {
  if (!schonBegruesst()) {
    app.innerHTML = '';
    await zeigeEinfuehrung(app, seitenVorAnmeldung());
    try {
      localStorage.setItem(BEGRUESST, '1');
    } catch {
      // Ohne Speicher kommt die Begrüßung eben beim nächsten Mal wieder.
    }
  }
  zeigeAnmeldung();
}

function zeigeAnmeldung(meldung = '') {
  document.title = 'Frag mal';
  app.innerHTML = `
    <main class="anmeldung">
      <div class="anmeldung-in">
        <img src="icon.svg" alt="" class="anmeldung-logo" width="72" height="72">
        <h1>Frag mal</h1>
        <p class="unter">Melde dich mit dem Konto an, das für dich angelegt wurde.</p>
        <form id="anmeldeform" novalidate>
          <label>E-Mail
            <input type="email" name="email" autocomplete="username" required inputmode="email" autocapitalize="off">
          </label>
          <label>Passwort
            <input type="password" name="passwort" autocomplete="current-password" required>
          </label>
          <button type="submit" class="knopf-haupt">Anmelden</button>
          <p class="meldung" role="alert">${maskiere(meldung)}</p>
        </form>
      </div>
    </main>`;
  const form = $('#anmeldeform');
  form.email.focus();
  form.addEventListener('submit', async (e) => {
    e.preventDefault();
    const knopf = form.querySelector('button');
    const meldungEl = form.querySelector('.meldung');
    const email = form.email.value.trim();
    const passwort = form.passwort.value;
    if (!email || !passwort) {
      meldungEl.textContent = 'Bitte E-Mail und Passwort eingeben.';
      return;
    }
    knopf.disabled = true;
    knopf.textContent = 'Melde an …';
    meldungEl.textContent = '';
    try {
      await anmelden(email, passwort);
      await zeigeApp();
    } catch (fehler) {
      meldungEl.textContent = fehler.message;
      knopf.disabled = false;
      knopf.textContent = 'Anmelden';
    }
  });
}

async function abgemeldet(meldung) {
  for (const lauf of zustand.laeufe.values()) {
    lauf.abmelden = true;
    lauf.ctrl.abort();
  }
  await abmelden();
  Object.assign(zustand, { gespraeche: [], aktuell: null, laeufe: new Map(), hinweis: null, ueberMich: '' });
  zeigeAnmeldung(meldung);
}

/* ---------- Gerüst ---------- */

async function zeigeApp() {
  app.innerHTML = `
    <div class="rahmen">
      <aside class="leiste" id="leiste" aria-label="Gespräche">
        <div class="leiste-kopf">
          <button type="button" class="knopf-neu" data-act="neu">
            <span aria-hidden="true">＋</span> Neuer Chat
          </button>
          <nav class="leiste-tabs" aria-label="Bereiche">${tabsHtml({ mitNamen: true })}</nav>
          <label class="suche">
            <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6.5"/><path d="M20 20l-4.2-4.2"/></svg>
            <input type="search" id="suche" placeholder="Chats durchsuchen" aria-label="Chats durchsuchen"
              autocomplete="off" enterkeyhint="search">
          </label>
        </div>
        <nav class="liste" id="liste"></nav>
        <div class="leiste-fuss">
          <div id="guthaben-leiste"></div>
          <button type="button" class="knopf-leise" data-act="einstellungen">Über mich &amp; Einstellungen</button>
        </div>
      </aside>
      <div class="schleier" data-act="leiste-zu"></div>
      <main class="haupt">
        <header class="kopf">
          <button type="button" class="knopf-kreis nur-schmal" data-act="leiste" aria-label="Gespräche zeigen">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4.5 8h15M4.5 15h9"/></svg>
          </button>
          <h1 class="titel" id="titel" data-act="titel-umbenennen" title="Umbenennen"></h1>
          <div class="kopf-rechts" id="kopf-rechts"></div>
        </header>
        <div class="verlauf" id="verlauf" aria-live="polite"></div>
        <form class="eingabe" id="eingabe">
          <div class="eingabe-in">
            <div class="anhang-reihe" id="anhang-reihe" hidden></div>
            <textarea id="frage" rows="1" placeholder="Schreib etwas …" aria-label="Nachricht"
              enterkeyhint="${grob ? 'enter' : 'send'}"></textarea>
            <div class="eingabe-leiste">
              <div class="wahl-halter plus-halter">
                <button type="button" class="knopf-rund" data-act="plusmenue" id="knopf-plus" aria-label="Dateien und Werkzeuge"
                  aria-haspopup="true" aria-expanded="false">
                  <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>
                </button>
                <div class="menue menue-links" id="plusmenue" role="menu" hidden></div>
              </div>
              <span class="werkzeug-chip" id="chip-websuche" hidden>
                <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.5 2.6 2.5 14.4 0 17M12 3.5c-2.5 2.6-2.5 14.4 0 17"/></svg>
                <span class="chip-text">Websuche</span></span>
              <input type="file" id="datei" accept="image/*,application/pdf,${DATEN_ENDUNGEN.map((e) => `.${e}`).join(',')}" multiple hidden>
              <span class="lueckenfueller"></span>
              <div class="wahl-halter modell-halter">
                <button type="button" class="knopf-modell" id="knopf-modell" data-act="modellmenue"
                  aria-haspopup="true" aria-expanded="false"></button>
                <div class="menue" id="modellmenue" role="menu" hidden></div>
              </div>
              ${kannHoeren ? `<button type="button" class="knopf-mikro" id="knopf-diktat" data-act="diktat" aria-label="Diktieren" aria-pressed="false">
                <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="9" y="3.5" width="6" height="11" rx="3"/><path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v2.5"/></svg>
              </button>` : ''}
              <button type="submit" class="knopf-senden" id="senden" aria-label="Senden">
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19V5M6 11l6-6 6 6"/></svg>
              </button>
            </div>
          </div>
          <p class="anhang-fehler" id="anhang-fehler" role="alert" hidden></p>
        </form>
        <nav class="tabs" id="tabs" aria-label="Bereiche">${tabsHtml()}</nav>
      </main>
      <aside class="artefakt-panel" id="artefakt" aria-label="Artefakt" hidden></aside>
    </div>
    <dialog id="einstellungen" class="dialog"></dialog>
    <dialog id="neuigkeit" class="dialog"></dialog>
    <dialog id="projekt-dialog" class="dialog"></dialog>
    <dialog id="sprachmodus" class="sprachmodus" aria-label="Sprachmodus"></dialog>`;

  const id = nutzerId();
  const [gespraeche, ueberMich, eingefuehrt, modell, aufwand, neuigkeit, websuche] = await Promise.all([
    speicher.gespraecheVon(id),
    speicher.holeEinstellung(id, 'ueberMich'),
    speicher.holeEinstellung(id, 'eingefuehrt'),
    speicher.holeEinstellung(id, 'modell'),
    speicher.holeEinstellung(id, 'aufwand'),
    speicher.holeEinstellung(id, 'neuigkeit'),
    speicher.holeEinstellung(id, 'websuche'),
  ]);
  zustand.websuche = websuche !== false;
  zustand.ultracode = (await speicher.holeEinstellung(id, 'ultracode')) === true;
  zustand.code = (await speicher.holeEinstellung(id, 'code')) !== false;
  zustand.gedaechtnisAn = (await speicher.holeEinstellung(id, 'gedaechtnisAn')) !== false;
  zustand.advisor = (await speicher.holeEinstellung(id, 'advisor')) === true;
  zustand.schnee = (await speicher.holeEinstellung(id, 'schnee')) ?? !wenigerBewegung();
  zustand.name = (await speicher.holeEinstellung(id, 'name')) ?? nameAusEmail(sitzung()?.nutzer?.email);
  zustand.projektSortierung = (await speicher.holeEinstellung(id, 'projektSortierung')) === 'name' ? 'name' : 'zuletzt';
  zustand.inkognito = false;
  zustand.projekte = (await speicher.holeEinstellung(id, 'projekte')) || [];
  zustand.aufgaben = (await speicher.holeEinstellung(id, 'aufgaben')) || null;
  zustand.wartend = (await speicher.holeEinstellung(id, 'aufgabenWartend')) || [];
  zustand.aufgabeStand = new Map();
  zustand.plaene = null;
  zustand.ansicht = null;
  wartendeSenden();
  ladeGedaechtnis();
  zustand.gespraeche = gespraeche;
  zustand.ueberMich = ueberMich || '';
  zustand.modell = modellAus(modell) || VORGABE.modell;
  zustand.aufwand = AUFWAENDE[aufwand] ? aufwand : VORGABE.aufwand;
  // Nach dem Neuladen für eine neue Fassung: dasselbe Gespräch wieder auf
  const platz = platzHolen(id, gespraeche);
  zustand.aktuell = platz?.g ?? null;
  speicher.dauerhaftBitten();

  const feld = $('#frage');
  feld.addEventListener('input', () => {
    passeHoeheAn(feld);
    zeichneSendeknopf();
  });
  feld.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey && !e.isComposing && !grob) {
      e.preventDefault();
      $('#eingabe').requestSubmit();
    }
  });
  $('#eingabe').addEventListener('submit', (e) => {
    e.preventDefault();
    const lauf = laufHier();
    if (lauf) {
      lauf.ctrl.abort();
      return;
    }
    diktat?.stopp();
    const text = feld.value;
    if (aufgabeStoppbar() && !text.trim()) {
      aufgabeStoppen(zustand.ansicht.aufgabe);
      return;
    }
    if (!text.trim() && !zustand.anhaenge.length) {
      // Leeres Feld: Der runde Knopf startet wie bei Claude den Sprachmodus
      if (kannHoeren && e.submitter?.id === 'senden') starteSprachmodus();
      return;
    }
    if (zustand.anhaenge.some((a) => a.laedt)) {
      zeigeAnhangFehler('Einen Moment, die Datei wird noch hochgeladen.');
      return;
    }
    const anhaenge = zustand.anhaenge;
    zustand.anhaenge = [];
    zeichneAnhaenge();
    feld.value = '';
    passeHoeheAn(feld);
    senden(text, anhaenge);
  });
  $('#datei').addEventListener('change', (e) => {
    anhaengeDazu([...e.target.files]);
    e.target.value = '';
  });
  // Ein Foto aus der Zwischenablage oder hineingezogen
  feld.addEventListener('paste', (e) => {
    const dateien = [...(e.clipboardData?.files || [])];
    if (dateien.length) {
      e.preventDefault();
      anhaengeDazu(dateien);
    }
  });
  const haupt = $('.haupt');
  haupt.addEventListener('dragover', (e) => {
    if ([...(e.dataTransfer?.types || [])].includes('Files')) e.preventDefault();
  });
  haupt.addEventListener('drop', (e) => {
    const dateien = [...(e.dataTransfer?.files || [])];
    if (!dateien.length) return;
    e.preventDefault();
    anhaengeDazu(dateien);
  });
  zeichneModellknopf();
  zeichneAnhaenge();

  zeichneListe();
  zeichneGespraech({ ansEnde: true });
  if (platz && !platz.unten) $('#verlauf').scrollTop = platz.oben;
  ladeGuthaben({ sofort: true });
  // Aufträge, die noch im Hintergrund laufen (App war zu), wieder abholen
  for (const g of zustand.gespraeche) if (g.hintergrund && !zustand.laeufe.has(g.id)) antwortHolen(g);
  if (!eingefuehrt) fuehreEin();
  else if (neuigkeit !== NEUIGKEIT.kennung) zeigeNeuigkeit(neuigkeit);
  else if (!grob) feld.focus();
}

/* Das Fenster mit den Neuigkeiten seit der zuletzt gesehenen; danach nicht wieder. */
async function zeigeNeuigkeit(gesehen) {
  const dialog = $('#neuigkeit');
  if (!dialog) return;
  const ab = NEUIGKEITEN.findIndex((n) => n.kennung === gesehen) + 1;
  dialog.innerHTML = `
    <form method="dialog" class="einst neuigkeit">
      ${NEUIGKEITEN.slice(ab).map((n) => `<h2>✨ ${n.titel}</h2>${n.html}`).join('')}
      <div class="reihe">
        <button type="submit" class="knopf-haupt" value="ok">Los geht’s</button>
      </div>
    </form>`;
  dialog.showModal();
  await speicher.setzeEinstellung(nutzerId(), 'neuigkeit', NEUIGKEIT.kennung);
}

/* Die Einführung nach der Anmeldung, einmal je Konto und Gerät, und auf
 * Wunsch aus den Einstellungen noch einmal. */
async function fuehreEin() {
  const id = nutzerId();
  const ergebnis = await zeigeEinfuehrung(app, seitenNachAnmeldung(zustand.ueberMich));
  if (nutzerId() !== id) return;
  await speicher.setzeEinstellung(id, 'eingefuehrt', true);
  await speicher.setzeEinstellung(id, 'neuigkeit', NEUIGKEIT.kennung);
  const neu = (ergebnis.ueberMich ?? '').trim();
  if (!ergebnis.uebersprungen && neu !== zustand.ueberMich) {
    zustand.ueberMich = neu;
    await speicher.setzeEinstellung(id, 'ueberMich', neu);
  }
  if (!zustand.aktuell?.nachrichten.length) zeichneGespraech();
  if (!grob) $('#frage')?.focus();
}

function passeHoeheAn(feld) {
  feld.style.height = 'auto';
  feld.style.height = `${Math.min(feld.scrollHeight, 220)}px`;
}

/* ---------- Liste ---------- */

/* Ein Gespräch passt zur Suche, wenn Titel oder ein Text darin sie enthält. */
function passtZurSuche(g, suche) {
  if (!suche) return true;
  const s = suche.toLocaleLowerCase('de');
  if ((g.titel || '').toLocaleLowerCase('de').includes(s)) return true;
  return g.nachrichten.some((n) => textAus(n.content).toLocaleLowerCase('de').includes(s));
}

/* Wie bei Claude: Heute, Gestern, Letzte 7 Tage, Letzte 30 Tage, dann Monate. */
function gruppeVon(ms) {
  const tag = (d) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const tage = Math.round((tag(new Date()) - tag(new Date(ms))) / 86_400_000);
  if (tage <= 0) return 'Heute';
  if (tage === 1) return 'Gestern';
  if (tage < 7) return 'Letzte 7 Tage';
  if (tage < 30) return 'Letzte 30 Tage';
  return new Date(ms).toLocaleDateString('de-DE', { month: 'long', year: 'numeric' });
}

function eintragHtml(g) {
  if (zustand.umbenennen === g.id) {
    return `<div class="eintrag aktiv"><input class="umbenennen" id="umbenennen" data-id="${g.id}"
      value="${maskiere(g.titel || '')}" aria-label="Neuer Titel" maxlength="120"></div>`;
  }
  return `
    <div class="eintrag${g.id === zustand.aktuell?.id ? ' aktiv' : ''}">
      <button type="button" class="eintrag-knopf" data-act="oeffne" data-id="${g.id}">
        <span class="eintrag-titel">${maskiere(g.titel || 'Ohne Titel')}</span>
      </button>
      <button type="button" class="eintrag-aktion" data-act="umbenennen" data-id="${g.id}" aria-label="Umbenennen">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16v4zM14 6l4 4"/></svg>
      </button>
      <button type="button" class="eintrag-aktion eintrag-weg" data-act="loesche" data-id="${g.id}" aria-label="Gespräch löschen">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>
      </button>
    </div>`;
}

function zeichneListe() {
  const liste = $('#liste');
  if (!liste) return;
  if (!zustand.gespraeche.length) {
    liste.innerHTML = '<p class="liste-leer">Noch keine Gespräche.</p>';
    return;
  }
  const treffer = zustand.gespraeche.filter((g) => passtZurSuche(g, zustand.suche.trim()));
  if (!treffer.length) {
    liste.innerHTML = `<p class="liste-leer">Nichts gefunden für „${maskiere(zustand.suche.trim())}“.</p>`;
    return;
  }
  let html = '';
  let gruppe = '';
  for (const g of treffer) {
    const neu = gruppeVon(g.geaendert);
    if (neu !== gruppe) {
      gruppe = neu;
      html += `<p class="liste-gruppe">${maskiere(gruppe)}</p>`;
    }
    html += eintragHtml(g);
  }
  liste.innerHTML = html;
  const feld = $('#umbenennen');
  if (feld) {
    feld.focus();
    feld.select();
  }
}

async function umbenennenFertig(speichern) {
  const feld = $('#umbenennen');
  const id = zustand.umbenennen;
  zustand.umbenennen = null;
  const g = zustand.gespraeche.find((x) => x.id === id);
  const titel = feld?.value.replace(/\s+/g, ' ').trim();
  if (speichern && g && titel && titel !== g.titel) {
    g.titel = titel;
    // Umbenennen schiebt das Gespräch nicht nach oben
    await speicher.speichereGespraech(g);
  }
  zeichneListe();
  if (zustand.aktuell?.id === id) zeichneGespraech();
}

/* ---------- Gespräch ---------- */

/* ---------- Rahmen wie in der Claude-App ---------- */

const ICONS = {
  chats: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M14.5 9.5h3a2.5 2.5 0 0 1 2.5 2.5v6.5l-2.5-1.8h-3.5A2.5 2.5 0 0 1 11.5 14.2"/><path d="M4 6.5A2.5 2.5 0 0 1 6.5 4h6A2.5 2.5 0 0 1 15 6.5v4a2.5 2.5 0 0 1-2.5 2.5H8l-4 3z"/></svg>',
  projekte: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 4h8M6 7h12"/><rect x="4" y="10" width="16" height="10" rx="2.5"/></svg>',
  artefakte: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="4" y="7" width="11" height="13" rx="2.2"/><path d="M9 4.5h8.5A2.5 2.5 0 0 1 20 7v10"/></svg>',
  code: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8.5 7 3.5 12l5 5M15.5 7l5 5-5 5"/></svg>',
  suche: '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="6.5"/><path d="M20 20l-4.2-4.2"/></svg>',
  geist: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5.5 20V11a6.5 6.5 0 0 1 13 0v9l-2.2-1.6-2.1 1.6-2.2-1.6-2.2 1.6-2.1-1.6z"/><circle cx="9.7" cy="11" r=".9" class="voll"/><circle cx="14.3" cy="11" r=".9" class="voll"/></svg>',
  schnee: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v18M4.2 7.5l15.6 9M4.2 16.5l15.6-9M9.5 4.5 12 6.5l2.5-2M9.5 19.5 12 17.5l2.5 2M3.6 10.6l3.1.6-.9 3M20.4 13.4l-3.1-.6.9-3M5.8 10l.9 3-3.1.6M18.2 14l-.9-3 3.1-.6"/></svg>',
  stift: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4.5H6.5a2 2 0 0 0-2 2v11a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2V12"/><path d="M17.5 3.8a1.8 1.8 0 0 1 2.6 2.6L12.5 14l-3.3.8.8-3.3z"/></svg>',
  sortieren: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4.5 7h15M7.5 12h9M10.5 17h3"/></svg>',
};

const TABS = [
  { tab: 'chats', act: 'tab-chats', name: 'Chats' },
  { tab: 'projekte', act: 'projekte', name: 'Projekte' },
  { tab: 'code', act: 'tab-code', name: 'Code' },
  { tab: 'artefakte', act: 'tab-artefakte', name: 'Artefakte' },
];

function tabJetzt() {
  const a = zustand.ansicht;
  if (a === 'projekte' || a?.projekt) return 'projekte';
  if (a === 'artefakte') return 'artefakte';
  if (a === 'code' || a === 'plaene' || a?.aufgabe) return 'code';
  return 'chats';
}

function tabsHtml({ mitNamen = false } = {}) {
  return TABS.map((t) => `<button type="button" class="tab" data-act="${t.act}" data-tab="${t.tab}"
    ${mitNamen ? '' : `aria-label="${t.name}"`}>${ICONS[t.tab]}${mitNamen ? `<span>${t.name}</span>` : ''}</button>`).join('');
}

/* Wie die Seite gerade aussieht: Startseite (neuer Chat), ein Chat, eine
 * Bereichsseite (Projekte, Artefakte) oder die Suche. Danach richten sich
 * Kopf, Eingabefeld und die Leiste unten. */
function artJetzt() {
  const a = zustand.ansicht;
  if (a === 'suche') return 'suche';
  if (a?.aufgabe) return 'chat';
  if (a) return 'bereich';
  return zustand.aktuell?.nachrichten.length ? 'chat' : 'start';
}

function kopfKnoepfe(art) {
  const knopf = (act, icon, label, gedrueckt) => `<button type="button" class="knopf-kreis" data-act="${act}" aria-label="${label}"${
    gedrueckt === undefined ? '' : ` aria-pressed="${gedrueckt}"`}>${ICONS[icon]}</button>`;
  if (art === 'start') {
    return `<div class="kreis-gruppe">${knopf('suche-oeffnen', 'suche', 'Chats durchsuchen')}${
      schneeZeit() ? knopf('schnee-umschalten', 'schnee', 'Schnee', zustand.schnee) : ''}${
      knopf('inkognito-umschalten', 'geist', 'Inkognito-Chat', zustand.inkognito)}</div>`;
  }
  if (art === 'chat' && zustand.ansicht?.aufgabe) return knopf('tab-code', 'code', 'Alle Aufgaben');
  if (art === 'chat') return knopf('neu', 'stift', 'Neuer Chat');
  if (zustand.ansicht === 'projekte' && zustand.projekte.length > 1) {
    return knopf('projekte-sortieren', 'sortieren', zustand.projektSortierung === 'name' ? 'Sortiert nach Name' : 'Sortiert nach zuletzt bearbeitet');
  }
  return '';
}

function zeichneRahmen() {
  const art = artJetzt();
  document.body.dataset.ansicht = art;
  const inkognito = Boolean(zustand.aktuell?.inkognito || (art === 'start' && zustand.inkognito));
  document.body.classList.toggle('inkognito', inkognito);
  const tab = tabJetzt();
  for (const k of app.querySelectorAll('[data-tab]')) {
    if (k.dataset.tab === tab) k.setAttribute('aria-current', 'page');
    else k.removeAttribute('aria-current');
  }
  const rechts = $('#kopf-rechts');
  if (rechts) rechts.innerHTML = kopfKnoepfe(art);
  const eingabe = $('#eingabe');
  if (eingabe) eingabe.hidden = zustand.ansicht === 'projekte' || zustand.ansicht === 'suche' || zustand.ansicht === 'plaene';
  // Bei Aufgaben gibt es (noch) keine Anhänge und keine Werkzeugwahl
  document.body.classList.toggle('code-ansicht', istCode());
  schnee(art === 'start' && !inkognito && schneeZeit() && zustand.schnee);
}

/* Der Vorname aus der E-Mail, bis man in den Einstellungen einen anderen
 * Namen einträgt: „amy.mueller@…“ → „Amy“. */
function nameAusEmail(email) {
  const teil = String(email || '').split('@')[0].match(/^[a-zäöüß]+/i)?.[0] || '';
  return teil.length > 1 ? teil[0].toLocaleUpperCase('de') + teil.slice(1).toLocaleLowerCase('de') : '';
}

/* Die Begrüßung, je nach Tageszeit, einmal je Öffnen ausgewürfelt. */
function grussText() {
  const n = zustand.name ? `, ${zustand.name}` : '';
  const h = new Date().getHours();
  const auswahl = h < 5 ? [`Noch wach${n}?`, `Gute Nacht${n}`]
    : h < 11 ? [`Guten Morgen${n}`, `Schönen Morgen${n}`]
      : h < 18 ? [`Hallo${n}`, `Schön, dass du da bist${n}`]
        : h < 23 ? [`Guten Abend${n}`, `Schönen Abend${n}`]
          : [`Noch wach${n}?`];
  if (zustand.gespraeche.length) auswahl.push(`Wieder am Start${n}`);
  zustand.grussWurf ??= Math.random();
  return auswahl[Math.floor(zustand.grussWurf * auswahl.length)];
}

const ZEICHEN = `<svg class="start-zeichen" viewBox="0 0 48 48" aria-hidden="true">
  <path d="M10 9h28a6 6 0 0 1 6 6v15a6 6 0 0 1-6 6H24l-9 7v-7h-5a6 6 0 0 1-6-6V15a6 6 0 0 1 6-6z"/>
  <circle cx="16.5" cy="22.5" r="2.6"/><circle cx="24" cy="22.5" r="2.6"/><circle cx="31.5" cy="22.5" r="2.6"/></svg>`;

function leererZustand() {
  if (zustand.inkognito) {
    return `
    <div class="leer start inkognito-start">
      <span class="start-geist">${ICONS.geist}</span>
      <h2 class="gruss">Inkognito-Chat</h2>
      <p>Dieser Chat wird nicht gespeichert und erscheint nicht in deinen Chats. Claude merkt sich
        nichts daraus und benutzt dein Gedächtnis nicht.</p>
    </div>`;
  }
  const tipp = istIOS() && !istInstalliert()
    ? `<p class="tipp">Tipp: Über <strong>Teilen → Zum Home-Bildschirm</strong> wird daraus eine App.
       Dann löscht Safari die Gespräche auch nicht, wenn du sie eine Weile nicht nutzt.</p>`
    : '';
  return `
    <div class="leer start">
      ${ZEICHEN}
      <h2 class="gruss">${maskiere(grussText())}</h2>
      ${tipp}
    </div>`;
}

/* Alle Artefakte aus allen Chats, von jedem die neueste Version. */
function alleArtefakte() {
  const liste = [];
  for (const g of zustand.gespraeche) {
    const neueste = new Map();
    for (const a of artefakteIn(g.nachrichten)) neueste.set(a.titel, a);
    for (const a of [...neueste.values()].reverse()) liste.push({ g, a });
  }
  return liste;
}

function vorschauHtml(a, mitRahmen) {
  if ((a.art === 'html' || a.art === 'svg') && mitRahmen) {
    const seite = a.art === 'svg'
      ? `<!doctype html><meta charset="utf-8"><style>html,body{margin:0;height:100%;display:grid;place-items:center;background:#fff}svg{max-width:100%;max-height:100%}</style>${a.inhalt}`
      : a.inhalt;
    return `<iframe class="kachel-rahmen" tabindex="-1" aria-hidden="true" sandbox="${a.art === 'html' ? 'allow-scripts' : ''}"
      loading="lazy" srcdoc="${maskiere(seite)}"></iframe>`;
  }
  const text = a.inhalt.slice(0, 600);
  return a.art === 'dokument'
    ? `<div class="kachel-text-vorschau md">${markdownZuHtml(text)}</div>`
    : `<pre class="kachel-code">${maskiere(text)}</pre>`;
}

function kachelnHtml() {
  const s = zustand.artefaktSuche.trim().toLocaleLowerCase('de');
  const alle = alleArtefakte().filter(({ a }) => !s || a.titel.toLocaleLowerCase('de').includes(s));
  const kacheln = alle.map(({ g, a }, i) => `
    <button type="button" class="kachel" data-act="artefakt-aus-liste" data-id="${g.id}" data-index="${a.index}" data-nr="${a.nr}">
      <span class="kachel-vorschau">${vorschauHtml(a, i < 12)}</span>
      <span class="kachel-unten"><strong>${maskiere(a.titel)}</strong>
        <span>${ARTEN[a.art].name} · ${maskiere(new Date(g.geaendert).toLocaleDateString('de-DE', { day: 'numeric', month: 'short' }))}</span></span>
    </button>`).join('');
  const leer = s
    ? `<p class="liste-leer">Nichts gefunden für „${maskiere(zustand.artefaktSuche.trim())}“.</p>`
    : `<div class="bereich-leer">
        <span class="bereich-symbol">${ICONS.artefakte}</span>
        <h3>Noch keine Artefakte</h3>
        <p>Wenn Claude etwas für dich baut oder schreibt – einen Brief, einen Plan, eine kleine Webseite
          oder eine Grafik –, findest du es hier wieder. Beschreib unten, was du brauchst.</p>
      </div>`;
  return kacheln || leer;
}

function artefakteSeiteHtml() {
  return `<div class="bereich">
    <h2 class="gross-titel">Artefakte</h2>
    <div class="blatt">
      ${alleArtefakte().length ? `<label class="suche">${ICONS.suche}
        <input type="search" id="artefakt-suche" placeholder="Artefakte durchsuchen" aria-label="Artefakte durchsuchen"
          value="${maskiere(zustand.artefaktSuche)}" autocomplete="off" enterkeyhint="search"></label>` : ''}
      <div class="kacheln" id="kacheln">${kachelnHtml()}</div>
    </div>
  </div>`;
}

function suchTrefferHtml() {
  const such = zustand.suche.trim();
  if (!such) return '<p class="liste-leer">Tippe, um in deinen Chats zu suchen.</p>';
  const treffer = zustand.gespraeche.filter((g) => passtZurSuche(g, such));
  if (!treffer.length) return `<p class="liste-leer">Nichts gefunden für „${maskiere(such)}“.</p>`;
  return treffer.map((g) => `<button type="button" class="such-treffer" data-act="oeffne" data-id="${g.id}">
    <strong>${maskiere(g.titel || 'Ohne Titel')}</strong><span>${maskiere(gruppeVon(g.geaendert))}</span></button>`).join('');
}

function suchSeiteHtml() {
  return `<div class="bereich such-seite">
    <div class="such-kopf">
      <button type="button" class="knopf-kreis" data-act="tab-chats" aria-label="Zurück">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg></button>
      <label class="suche">${ICONS.suche}
        <input type="search" id="suche-seite" placeholder="Chats durchsuchen" aria-label="Chats durchsuchen"
          value="${maskiere(zustand.suche)}" autocomplete="off" enterkeyhint="search"></label>
    </div>
    <div class="such-liste" id="such-liste">${suchTrefferHtml()}</div>
  </div>`;
}

function anhangHtml(a, { weg = null } = {}) {
  const x = weg === null ? '' : `<button type="button" class="anhang-weg" data-act="anhang-weg" data-index="${weg}"
    aria-label="${maskiere(a.name)} entfernen"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button>`;
  if (a.art === 'bild') {
    return `<div class="anhang bild"><img src="${datenUrl(a)}" alt="${maskiere(a.name)}">${x}</div>`;
  }
  const zeichen = a.art === 'datei' ? endungAus(a.name) : 'PDF';
  return `<div class="anhang pdf${a.art === 'datei' ? ' datei' : ''}"><span class="pdf-zeichen" aria-hidden="true">${maskiere(zeichen)}</span>
    <span class="anhang-name">${maskiere(a.name)}${a.laedt ? ' <em>lädt hoch …</em>' : ''}</span>${x}</div>`;
}

/* Code, den Claude ausgeführt hat – wie bei Claude zum Aufklappen, darunter
 * die Diagramme und Dateien, die dabei entstanden sind. */
const CODE_WERKZEUGE = ['code_execution', 'bash_code_execution', 'text_editor_code_execution'];

function codeSchritt(aufruf, ergebnis) {
  const e = ergebnis?.content || {};
  const ein = aufruf.input || {};
  let code = '';
  let titel = 'Code';
  if (aufruf.name === 'text_editor_code_execution') {
    titel = ein.command === 'view' ? 'Datei angesehen' : ein.command === 'create' ? 'Datei angelegt' : 'Datei geändert';
    code = `${ein.path || ''}${ein.file_text ? `\n\n${ein.file_text}` : ''}`;
  } else {
    code = String(ein.code ?? ein.command ?? '');
  }
  const ausgabe = [e.stdout, e.stderr].filter((t) => typeof t === 'string' && t.trim()).join('\n').trim();
  const fehler = e.type && /error/.test(e.type) ? `Fehler: ${e.error_code || 'unbekannt'}` : '';
  return `<div class="code-schritt"><p class="code-titel">${maskiere(titel)}</p>
    <pre><code>${maskiere(code.slice(0, 20000))}</code></pre>
    ${ausgabe || fehler ? `<pre class="code-ausgabe">${maskiere((ausgabe || fehler).slice(0, 20000))}</pre>` : ''}</div>`;
}

function dateiHtml(id) {
  const d = zustand.aktuell?.dateien?.[id];
  if (!d) return '';
  if (d.daten && /^image\/(png|jpe?g|gif|webp|svg\+xml)$/.test(d.medienTyp || '')) {
    return `<figure class="code-bild"><img src="${datenUrl(d)}" alt="${maskiere(d.name)}"></figure>`;
  }
  if (!d.daten) return `<p class="datei-link">${maskiere(d.name)} <em>(zu groß zum Laden)</em></p>`;
  return `<a class="datei-link" href="${datenUrl(d)}" download="${maskiere(d.name)}">
    <span class="pdf-zeichen" aria-hidden="true">${maskiere(endungAus(d.name))}</span> ${maskiere(d.name)}</a>`;
}

function codeHtml(inhalt) {
  if (!Array.isArray(inhalt)) return '';
  const aufrufe = inhalt.filter((b) => b?.type === 'server_tool_use' && CODE_WERKZEUGE.includes(b.name));
  if (!aufrufe.length) return '';
  const ergebnisse = inhalt.filter((b) => /code_execution_tool_result$/.test(b?.type || ''));
  const schritte = aufrufe.map((a) => codeSchritt(a, ergebnisse.find((r) => r.tool_use_id === a.id))).join('');
  const ids = ergebnisse.flatMap((r) => (Array.isArray(r.content?.content) ? r.content.content : []))
    .map((d) => d?.file_id).filter(Boolean);
  const n = aufrufe.length;
  return `<details class="code-hinweis"><summary>Code ausgeführt${n > 1 ? ` (${n} Schritte)` : ''}</summary>${schritte}</details>
    ${[...new Set(ids)].map(dateiHtml).join('')}`;
}

const SYMBOLE = {
  kopieren: '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="8" y="8" width="12" height="12" rx="2"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/></svg>',
  bearbeiten: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16v4zM14 6l4 4"/></svg>',
  neu: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 11a8 8 0 1 0-2.3 5.7M20 5v6h-6"/></svg>',
  zurueck: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 6l-6 6 6 6"/></svg>',
  vor: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>',
};

/* ‹ 2 / 3 › – wenn es an dieser Stelle mehrere Versionen gibt */
function versionenHtml(index) {
  const v = variantenAn(zustand.aktuell, index);
  if (!v) return '';
  return `<span class="versionen">
    <button type="button" class="knopf-icon" data-act="version" data-index="${index}" data-nr="${v.aktiv - 1}"
      aria-label="Vorige Version"${v.aktiv === 0 ? ' disabled' : ''}>${SYMBOLE.zurueck}</button>
    <span>${v.aktiv + 1} / ${v.anzahl}</span>
    <button type="button" class="knopf-icon" data-act="version" data-index="${index}" data-nr="${v.aktiv + 1}"
      aria-label="Nächste Version"${v.aktiv === v.anzahl - 1 ? ' disabled' : ''}>${SYMBOLE.vor}</button>
  </span>`;
}

/* Claudes Gedanken (Zusammenfassung), aufklappbar wie bei Claude */
function gedankenHtml(text, { laeuft = false } = {}) {
  if (!text.trim() && !laeuft) return '';
  return `<details class="gedanken"${laeuft ? ' data-laeuft' : ''}>
    <summary>${laeuft ? 'Denkt nach …' : 'Gedanken'}</summary>
    <div class="gedanken-text md">${markdownZuHtml(text)}</div>
  </details>`;
}

function gedankenAus(inhalt) {
  if (!Array.isArray(inhalt)) return '';
  return inhalt.filter((b) => b?.type === 'thinking' && b.thinking).map((b) => b.thinking).join('\n\n');
}

/* Die Quellen einer Antwort mit Websuche: was Claude zitiert hat, sonst die
 * gelesenen Seiten, sonst die ersten Suchtreffer. Jede Adresse einmal, nur
 * http(s). */
function quellenAus(inhalt) {
  if (!Array.isArray(inhalt)) return [];
  const gesehen = new Map();
  const dazu = (url, titel) => {
    if (typeof url !== 'string' || !/^https?:\/\//i.test(url) || gesehen.has(url)) return;
    gesehen.set(url, String(titel || ''));
  };
  for (const b of inhalt) {
    if (b?.type === 'text') for (const c of b.citations || []) dazu(c?.url, c?.title);
  }
  if (!gesehen.size) {
    for (const b of inhalt) {
      if (b?.type === 'web_fetch_tool_result') dazu(b.content?.url, b.content?.content?.title);
    }
  }
  // Ohne Zitate (Opus filtert Suchergebnisse oft erst per Code): die ersten Treffer
  if (!gesehen.size) {
    for (const b of inhalt) {
      if (b?.type === 'web_search_tool_result' && Array.isArray(b.content)) {
        for (const r of b.content.slice(0, 5)) dazu(r?.url, r?.title);
      }
    }
  }
  return [...gesehen].map(([url, titel]) => ({ url, titel }));
}

function quellenHtml(inhalt) {
  const quellen = quellenAus(inhalt);
  if (!quellen.length) return '';
  return `<div class="quellen"><span class="quellen-titel">Quellen</span>${quellen.map((q) => {
    let seite = q.url;
    try { seite = new URL(q.url).hostname.replace(/^www\./, ''); } catch { /* bleibt die Adresse */ }
    return `<a class="quelle" href="${maskiere(q.url)}" target="_blank" rel="noopener noreferrer" title="${maskiere(q.titel || q.url)}">
      <span class="quelle-seite">${maskiere(seite)}</span>${q.titel ? `<span class="quelle-titel">${maskiere(q.titel)}</span>` : ''}</a>`;
  }).join('')}</div>`;
}

function hatGesucht(inhalt) {
  return Array.isArray(inhalt) && inhalt.some((b) => b?.type === 'server_tool_use' && /^web_(search|fetch)$/.test(b.name));
}

function beraterGefragt(inhalt) {
  return Array.isArray(inhalt) && inhalt.some((b) => b?.type === 'server_tool_use' && b.name === 'advisor');
}

/* Ergebnisse eigener Werkzeuge stehen als „user“-Nachricht im Gespräch, sind
 * aber keine Frage. */
function nurWerkzeugErgebnis(n) {
  return n?.role === 'user' && Array.isArray(n.content) && n.content.length > 0 &&
    n.content.every((b) => b?.type === 'tool_result');
}

/* Die echte Frage, auf die eine Antwort an dieser Stelle antwortet. */
function frageVor(nachrichten, index) {
  for (let i = index; i >= 0; i--) {
    if (nachrichten[i]?.role === 'user' && !nurWerkzeugErgebnis(nachrichten[i])) return i;
  }
  return -1;
}

function werkzeugNotizen(inhalt) {
  if (!Array.isArray(inhalt)) return '';
  const nachrichten = zustand.aktuell?.nachrichten || [];
  return inhalt.map((b, nr) => {
    if (b?.type !== 'tool_use') return '';
    if (b.name === 'erinnerung') {
      const vergessen = b.input?.aktion === 'vergessen';
      return `<p class="berater-hinweis gemerkt">${vergessen ? 'Vergessen' : 'Gemerkt'}: ${maskiere(String(b.input?.text || ''))}</p>`;
    }
    if (b.name === 'helfer') {
      const auftraege = Array.isArray(b.input?.auftraege) ? b.input.auftraege : [];
      return `<details class="helfer-hinweis"><summary>Ultracode: mit ${auftraege.length} Helfern gearbeitet</summary>
        <ul>${auftraege.map((a) => `<li>${maskiere(String(a?.titel || ''))}</li>`).join('')}</ul></details>`;
    }
    if (b.name === 'artefakt') {
      const a = artefakteIn(nachrichten).find((x) => x.index === nachrichten.findIndex((m) => m.content === inhalt) && x.nr === nr);
      return a ? karteHtml(a) : '';
    }
    return '';
  }).join('');
}

function nachrichtHtml(n, index) {
  const laeuft = zustand.laeufe.has(zustand.aktuell?.id);
  if (nurWerkzeugErgebnis(n)) return '';
  if (n.role === 'user') {
    const text = typeof n.content === 'string' ? n.content : textAus(n.content);
    const anhaenge = anhaengeAus(n.content);
    const anhangTeil = anhaenge.length ? `<div class="anhaenge">${anhaenge.map((a) => anhangHtml(a)).join('')}</div>` : '';
    if (zustand.bearbeite === index) {
      return `<div class="nachricht von-mir bearbeiten">
        ${anhangTeil}
        <div class="bearbeiten-feld">
          <textarea id="bearbeitet" rows="3" aria-label="Frage bearbeiten">${maskiere(text)}</textarea>
          <div class="reihe">
            <button type="button" class="knopf-leise" data-act="bearbeiten-abbrechen">Abbrechen</button>
            <button type="button" class="knopf-haupt" data-act="bearbeiten-senden" data-index="${index}">Senden</button>
          </div>
        </div></div>`;
    }
    return `<div class="nachricht von-mir">
      ${anhangTeil}
      ${text.trim() ? `<div class="blase">${maskiere(text)}</div>` : ''}
      <div class="werkzeuge">
        ${versionenHtml(index)}
        <button type="button" class="knopf-icon" data-act="kopieren" data-index="${index}" aria-label="Kopieren">${SYMBOLE.kopieren}</button>
        ${laeuft ? '' : `<button type="button" class="knopf-icon" data-act="bearbeite" data-index="${index}" aria-label="Bearbeiten">${SYMBOLE.bearbeiten}</button>`}
      </div></div>`;
  }
  const text = textAus(n.content);
  const berater = beraterGefragt(n.content) ? '<p class="berater-hinweis">Hat Fable 5.2 um Rat gefragt</p>' : '';
  // Werkzeuge (Kopieren, Neu erzeugen) nur am Ende einer Antwort; dazwischen
  // liegen Aufrufe eigener Werkzeuge
  const ende = !nurWerkzeugErgebnis(zustand.aktuell?.nachrichten[index + 1]);
  const stelle = frageVor(zustand.aktuell?.nachrichten || [], index) + 1;
  if (!ende) {
    return `<div class="nachricht von-claude zwischen">
      ${gedankenHtml(gedankenAus(n.content))}${berater}
      ${text.trim() ? `<div class="md">${markdownZuHtml(text)}</div>` : ''}
      ${codeHtml(n.content)}
      ${werkzeugNotizen(n.content)}</div>`;
  }
  return `
    <div class="nachricht von-claude">
      ${gedankenHtml(gedankenAus(n.content))}${berater}
      ${hatGesucht(n.content) && !quellenAus(n.content).length ? '<p class="berater-hinweis">Hat im Netz gesucht</p>' : ''}
      ${codeHtml(n.content)}
      <div class="md">${markdownZuHtml(text)}</div>
      ${werkzeugNotizen(n.content)}
      ${quellenHtml(n.content)}
      <div class="werkzeuge">
        <button type="button" class="knopf-icon" data-act="kopieren" data-index="${index}" aria-label="Kopieren">${SYMBOLE.kopieren}</button>
        ${laeuft ? '' : `<button type="button" class="knopf-icon" data-act="neu-erzeugen" data-index="${stelle}" aria-label="Neu erzeugen">${SYMBOLE.neu}</button>`}
        ${versionenHtml(stelle)}
      </div>
    </div>`;
}

function laufHier() {
  return zustand.aktuell ? zustand.laeufe.get(zustand.aktuell.id) : undefined;
}

function minutenSeit(seit) {
  const min = Math.floor((Date.now() - seit) / 60_000);
  return min < 1 ? 'gerade eben' : min === 1 ? 'seit 1 Minute' : `seit ${min} Minuten`;
}

function laufendHtml(l) {
  if (l.hintergrund) {
    return `<div class="nachricht von-claude laufend" id="laufend">
      <div class="denkt" role="status"><span></span><span></span><span></span>
        <em>arbeitet im Hintergrund · ${minutenSeit(l.hintergrund)}${l.ohneNetz ? ' · wartet auf Netz' : ''}</em></div>
      <p class="klein hintergrund-hinweis">Das dauert länger als 2 Minuten. Claude rechnet jetzt ohne Zeitlimit
        weiter und schickt die ganze Antwort auf einmal, meist nach ein paar Minuten. Du kannst die App solange schließen.</p></div>`;
  }
  const zustandText = l.helfer ? `arbeitet mit ${l.helfer} Helfern${l.helferFertig ? ` (${l.helferFertig} fertig)` : ''}`
    : l.werkzeug === 'artefakt' ? 'erstellt ein Artefakt'
    : l.werkzeug === 'rechnet' ? 'führt Code aus'
    : l.werkzeug === 'sucht' ? 'sucht im Netz'
    : l.werkzeug === 'liest' ? 'liest eine Seite'
      : l.berater ? 'fragt Fable um Rat' : l.denkt ? 'denkt nach' : 'liest';
  const status = `<div class="denkt" role="status"><span></span><span></span><span></span>
      <em>${zustandText}</em></div>`;
  // Die Gedanken stehen wie bei Claude zum Aufklappen da, solange sie entstehen
  const gedanken = l.gedanken ? gedankenHtml(l.gedanken, { laeuft: !l.text }) : '';
  const offen = l.gedankenOffen ? gedanken.replace('<details', '<details open') : gedanken;
  if (!l.text) {
    return `<div class="nachricht von-claude laufend" id="laufend">${offen}${status}</div>`;
  }
  // Fragt Opus mitten in der Antwort um Rat, steht der Hinweis unter dem Text.
  return `<div class="nachricht von-claude laufend" id="laufend">${offen}<div class="md">${markdownZuHtml(l.text)}</div>${l.berater || l.werkzeug ? status : ''}</div>`;
}

/* Steht als Letztes eine Frage ohne Antwort da und läuft nichts mehr, etwa
 * weil das Handy die Verbindung gekappt und die App neu geladen hat, sagt
 * die App das, statt still zu bleiben. */
function ohneAntwort(g) {
  return g?.nachrichten.at(-1)?.role === 'user' && !zustand.laeufe.has(g.id);
}

function hinweisHtml(h = zustand.hinweis) {
  return `<div class="hinweis${h.nochmal ? ' fehler' : ''}" role="alert">
    <p>${maskiere(h.text)}</p>
    ${h.nochmal ? '<button type="button" class="knopf-klein" data-act="nochmal">Nochmal versuchen</button>' : ''}
  </div>`;
}

function amEnde(el) {
  return el.scrollHeight - el.scrollTop - el.clientHeight < 120;
}

function aktuellesProjekt() {
  const id = zustand.ansicht?.projekt ?? zustand.aktuell?.projekt;
  return zustand.projekte.find((p) => p.id === id) || null;
}

async function speichereProjekte() {
  await speicher.setzeEinstellung(nutzerId(), 'projekte', zustand.projekte);
}

/* Eine Bereichsseite statt eines Gesprächs: Projekte, ein Projekt,
 * Artefakte oder die Suche */
function zeichneSeite(verlauf) {
  const a = zustand.ansicht;
  const p = aktuellesProjekt();
  let seite;
  let titel = '';
  if (a === 'code') {
    seite = codeSeiteHtml({ aufgaben: aufgabenMitWartenden(), laden: true, fehler: zustand.aufgabenFehler,
      filter: zustand.codeFilter, gruppe: zustand.codeGruppe, modellName, gruppeVon: gruppeVonIso });
    document.title = 'Code · Frag mal';
    $('#frage').placeholder = 'Aufgabe für Claude';
  } else if (a === 'plaene') {
    seite = plaeneSeiteHtml(zustand.plaene, { modellName, fehler: zustand.plaeneFehler });
    document.title = 'Geplante Aufgaben · Frag mal';
  } else if (a?.aufgabe) {
    const auf = aufgabeVon(a.aufgabe);
    seite = aufgabeSeiteHtml(auf, zustand.aufgabeStand.get(a.aufgabe) ?? (auf?.status === 'offline' ? { ereignisse: [{ art: 'du', text: auf.text }] } : null));
    titel = auf?.titel || 'Aufgabe';
    document.title = `${titel} · Frag mal`;
    $('#frage').placeholder = 'Antworten';
  } else if (a === 'artefakte') {
    seite = artefakteSeiteHtml();
    document.title = 'Artefakte · Frag mal';
    $('#frage').placeholder = 'Neues Artefakt';
  } else if (a === 'suche') {
    seite = suchSeiteHtml();
    document.title = 'Suchen · Frag mal';
  } else if (a === 'projekte' || !p) {
    seite = uebersichtHtml(zustand.projekte, zustand.gespraeche, zustand.projektSortierung);
    document.title = 'Projekte · Frag mal';
  } else {
    seite = `<div class="verlauf-in">${projektHtml(p, zustand.gespraeche)}</div>`;
    titel = p.name;
    document.title = `${p.name} · Frag mal`;
    $('#frage').placeholder = `Neuer Chat in „${p.name}“`;
  }
  $('#titel').textContent = titel;
  const unten = a?.aufgabe && amEnde(verlauf);
  const offen = new Set([...verlauf.querySelectorAll('details[open][data-id]')].map((d) => d.dataset.id));
  verlauf.innerHTML = seite;
  for (const d of verlauf.querySelectorAll('details[data-id]')) if (offen.has(d.dataset.id)) d.open = true;
  verlauf.scrollTop = unten || (a?.aufgabe && !verlauf.dataset.aufgabe) ? verlauf.scrollHeight : 0;
  verlauf.dataset.aufgabe = a?.aufgabe ?? '';
  zeichneSendeknopf();
  zeichneModellknopf();
  zeichneArtefakt();
  zeichneRahmen();
  if (a === 'suche' && !grob) $('#suche-seite')?.focus();
}

function zeichneGespraech({ ansEnde = false } = {}) {
  const verlauf = $('#verlauf');
  if (!verlauf) return;
  if (zustand.ansicht) {
    zeichneSeite(verlauf);
    return;
  }
  const g = zustand.aktuell;
  $('#frage').placeholder = g?.inkognito || (!g && zustand.inkognito) ? 'Inkognito fragen' : 'Claude fragen';
  const bleibUnten = ansEnde || amEnde(verlauf);
  const projekt = g?.projekt ? zustand.projekte.find((p) => p.id === g.projekt) : null;
  $('#titel').textContent = g?.nachrichten.length ? `${projekt ? `${projekt.name} › ` : ''}${g.titel || 'Ohne Titel'}` : '';
  document.title = g?.titel ? `${g.titel} · Frag mal` : 'Frag mal';
  zeichneRahmen();

  if (!g || !g.nachrichten.length) {
    // Die Startseite: Begrüßung in der Mitte
    verlauf.innerHTML = leererZustand();
    verlauf.scrollTop = 0;
    zeichneSendeknopf();
    zeichneModellknopf();
    zeichneArtefakt();
    return;
  }
  let html = g.nachrichten.map(nachrichtHtml).join('');
  if (zustand.laeufe.has(g.id)) html += laufendHtml(zustand.laeufe.get(g.id));
  if (zustand.hinweis?.id === g.id) html += hinweisHtml();
  else if (ohneAntwort(g)) html += hinweisHtml({ text: 'Darauf ist keine Antwort angekommen.', nochmal: true });
  verlauf.innerHTML = `<div class="verlauf-in">${html}</div>`;
  zeichneSendeknopf();
  zeichneModellknopf();
  zeichneArtefakt();
  if (bleibUnten) verlauf.scrollTop = verlauf.scrollHeight;
}

let geplant = false;
function zeichneLaufendBald() {
  if (geplant) return;
  geplant = true;
  requestAnimationFrame(() => {
    geplant = false;
    const el = $('#laufend');
    const verlauf = $('#verlauf');
    const lauf = laufHier();
    if (!el || !lauf) return;
    const bleibUnten = amEnde(verlauf);
    el.outerHTML = laufendHtml(lauf);
    if (bleibUnten) verlauf.scrollTop = verlauf.scrollHeight;
  });
}

function zeigeProjektFehler(text) {
  const el = $('#projekt-fehler');
  if (!el) return;
  el.textContent = text;
  el.hidden = false;
}

app.addEventListener('submit', async (e) => {
  if (e.target.id === 'plan-form') {
    e.preventDefault();
    const [stunde, minute] = ($('#plan-zeit').value || '07:00').split(':').map(Number);
    const art = $('#plan-art').value;
    const { modell, aufwand } = aktuelleWahl();
    const knopf = e.target.querySelector('[type=submit]');
    knopf.disabled = true;
    try {
      const d = await codeAnfrage({
        art: 'plan-anlegen', name: $('#plan-name').value, text: $('#plan-text').value, modell, aufwand,
        ueberMich: zustand.ueberMich, zeit: { art, stunde, minute, tag: Number($('#plan-tag').value) },
      });
      zustand.plaene = [...(zustand.plaene ?? []), d.plan];
      $('#projekt-dialog')?.close();
      zeichneCode();
    } catch (fehler) {
      const f = $('#plan-fehler');
      f.textContent = fehler.message;
      f.hidden = false;
      knopf.disabled = false;
    }
    return;
  }
  if (e.target.id !== 'projekt-neu') return;
  e.preventDefault();
  const name = $('#projekt-name')?.value.trim();
  if (!name) return;
  const p = neuesProjekt(name);
  zustand.projekte = [p, ...zustand.projekte];
  await speichereProjekte();
  $('#projekt-dialog')?.close();
  zustand.ansicht = { projekt: p.id };
  zeichneGespraech();
});

/* ---------- Artefakte (artefakt.js) ---------- */

function offenesArtefakt() {
  const o = zustand.artefakt;
  if (!o || !zustand.aktuell) return null;
  return artefakteIn(zustand.aktuell.nachrichten).find((a) => a.index === o.index && a.nr === o.nr) || null;
}

function zeigeArtefakt(wahl) {
  zustand.artefakt = wahl;
  zeichneArtefakt();
}

function zeichneArtefakt() {
  const panel = $('#artefakt');
  if (!panel) return;
  const a = offenesArtefakt();
  panel.hidden = !a;
  document.body.classList.toggle('artefakt-offen', Boolean(a));
  if (!a) {
    panel.innerHTML = '';
    return;
  }
  const versionen = versionenVon(zustand.aktuell.nachrichten, a);
  const pos = versionen.findIndex((v) => v.index === a.index && v.nr === a.nr);
  const knopf = (v, label, symbol) => (v
    ? `<button type="button" class="knopf-icon" data-act="artefakt-version" data-index="${v.index}" data-nr="${v.nr}" aria-label="${label}">${symbol}</button>`
    : `<button type="button" class="knopf-icon" disabled aria-label="${label}">${symbol}</button>`);
  panel.innerHTML = `
    <header class="artefakt-kopf">
      <div class="artefakt-titel"><strong>${maskiere(a.titel)}</strong>
        <span>${ARTEN[a.art].name}${a.sprache ? ` · ${maskiere(a.sprache)}` : ''}</span></div>
      ${versionen.length > 1 ? `<span class="versionen">${knopf(versionen[pos - 1], 'Vorige Version', SYMBOLE.zurueck)}
        <span>${pos + 1} / ${versionen.length}</span>${knopf(versionen[pos + 1], 'Nächste Version', SYMBOLE.vor)}</span>` : ''}
      <button type="button" class="knopf-klein" data-act="artefakt-kopieren">Kopieren</button>
      <button type="button" class="knopf-klein" data-act="artefakt-laden">Herunterladen</button>
      <button type="button" class="knopf-icon" data-act="artefakt-zu" aria-label="Schließen">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button>
    </header>
    <div class="artefakt-inhalt">${inhaltHtml(a)}</div>`;
}

/* ---------- Anhänge und Modellwahl im Eingabefeld ---------- */

function zeigeAnhangFehler(text) {
  const el = $('#anhang-fehler');
  if (!el) return;
  el.textContent = text;
  el.hidden = !text;
}

async function anhaengeDazu(dateien) {
  zeigeAnhangFehler('');
  for (const datei of dateien) {
    if (zustand.anhaenge.length >= GRENZEN.anzahl) {
      zeigeAnhangFehler(`Höchstens ${GRENZEN.anzahl} Anhänge pro Nachricht.`);
      break;
    }
    let a;
    try {
      a = await anhangLesen(datei);
    } catch (fehler) {
      zeigeAnhangFehler(fehler instanceof AnhangFehler ? fehler.message : 'Die Datei ließ sich nicht lesen.');
    }
    if (a?.art === 'datei') {
      // Gleich hochladen; bis dahin steht „lädt hoch …“ daran
      a.laedt = true;
      zustand.anhaenge.push(a);
      zeichneAnhaenge();
      try {
        const token = await gueltigesToken();
        if (!token) throw new Error('Bitte neu anmelden.');
        a.fileId = await dateiHochladen({ token, name: a.name, medienTyp: a.medienTyp, daten: a.daten });
        delete a.daten;
        a.laedt = false;
      } catch (fehler) {
        zustand.anhaenge = zustand.anhaenge.filter((x) => x !== a);
        zeigeAnhangFehler(`„${a.name}“ ließ sich nicht hochladen: ${fehler.message}`);
      }
    } else if (a) {
      zustand.anhaenge.push(a);
    }
    zeichneAnhaenge();
  }
  if (!grob) $('#frage')?.focus();
}

function zeichneAnhaenge() {
  const reihe = $('#anhang-reihe');
  if (!reihe) return;
  reihe.hidden = !zustand.anhaenge.length;
  reihe.innerHTML = zustand.anhaenge.map((a, i) => anhangHtml(a, { weg: i })).join('');
}

/* Die Wahl gilt für das offene Gespräch ab der nächsten Frage und für neue
 * Gespräche – wie bei Claude. (Ältere Gespräche ohne Wahl laufen weiter
 * mit der Vorgabe.) */
function aktuelleWahl() {
  const k = zustand.aktuell?.kontext;
  return {
    modell: modellAus(k?.modell) || zustand.modell,
    aufwand: AUFWAENDE[k?.aufwand] ? k.aufwand : zustand.aufwand,
    // Ältere Gespräche ohne Angabe: Websuche an, wie in der Funktion
    websuche: k ? k.websuche !== false : zustand.websuche,
    code: k ? k.code !== false : zustand.code,
    ultracode: k ? k.ultracode === true : zustand.ultracode,
    advisor: k ? k.advisor === true : zustand.advisor,
  };
}

/* Ultracode gibt es wie bei Claude nur mit den aktuellen Modellen, und nicht
 * im Hintergrund (da arbeiten keine Helfer mit). */
function ultracodeMoeglich(modell, aufwand) {
  return !MODELLE[modell]?.aelter && !HINTERGRUND.has(aufwand);
}

const akt0 = (e) => e.target.closest('[data-act]')?.dataset.act;

function zeichnePlusmenue(offen) {
  const menue = $('#plusmenue');
  const knopf = $('#knopf-plus');
  if (!menue || !knopf) return;
  menue.hidden = !offen;
  knopf.setAttribute('aria-expanded', String(offen));
  if (!offen) return;
  const { websuche, code } = aktuelleWahl();
  menue.innerHTML = `
    <button type="button" role="menuitem" class="menue-zeile" data-act="anhang">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 12.5l-7.8 7.8a5 5 0 0 1-7.1-7.1l8.5-8.5a3.3 3.3 0 0 1 4.7 4.7l-8.5 8.5a1.7 1.7 0 0 1-2.4-2.4l7.8-7.8"/></svg>
      Dateien hinzufügen</button>
    <button type="button" role="menuitemcheckbox" aria-checked="${websuche}" class="menue-zeile" data-act="websuche-umschalten">
      <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="8.5"/><path d="M3.5 12h17M12 3.5c2.5 2.6 2.5 14.4 0 17M12 3.5c-2.5 2.6-2.5 14.4 0 17"/></svg>
      Websuche
      <span class="schalter${websuche ? ' an' : ''}" aria-hidden="true"><span></span></span>
    </button>
    <button type="button" role="menuitemcheckbox" aria-checked="${code}" class="menue-zeile" data-act="code-umschalten">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 7l-5 5 5 5M16 7l5 5-5 5M13.5 4.5l-3 15"/></svg>
      Code ausführen
      <span class="schalter${code ? ' an' : ''}" aria-hidden="true"><span></span></span>
    </button>`;
}

function zeichneModellknopf() {
  const knopf = $('#knopf-modell');
  if (!knopf) return;
  const { modell, aufwand, websuche } = aktuelleWahl();
  const chip = $('#chip-websuche');
  if (chip) chip.hidden = !websuche;
  knopf.innerHTML = `<span class="knopf-modell-text">${maskiere(MODELLE[modell].kurz)}${aufwand === 'medium' ? '' : ` · ${maskiere(AUFWAENDE[aufwand].name)}`}</span>
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>`;
}

function zeichneModellmenue(offen) {
  const menue = $('#modellmenue');
  const knopf = $('#knopf-modell');
  if (!menue || !knopf) return;
  menue.hidden = !offen;
  knopf.setAttribute('aria-expanded', String(offen));
  if (!offen) return;
  const { modell, aufwand, ultracode, advisor } = aktuelleWahl();
  const kurzName = (a) => a.name.replace(/ \(.*\)$/, '');
  const haken = '<svg class="haken" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>';
  const pfeil = (offen) => `<svg class="pfeil${offen ? ' offen' : ''}" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>`;
  const zeile = ([k, m]) => `
      <button type="button" role="menuitemradio" aria-checked="${k === modell}" class="menue-punkt mit-haken${k === modell ? ' an' : ''}"
        data-act="waehle-modell" data-wert="${k}">
        <span class="menue-name">${maskiere(m.kurz)}</span>
        <span class="menue-text">${maskiere(m.zeile)}</span>
        ${k === modell ? haken : ''}
      </button>`;
  const alle = Object.entries(MODELLE);
  // Ist ein älteres Modell gewählt, steht „Weitere Modelle“ gleich offen
  const weitereOffen = zustand.weitereOffen ?? Boolean(MODELLE[modell]?.aelter);
  const uc = ultracodeMoeglich(modell, aufwand);
  // Wie bei Claude: Titel mit ✕, dann Karten für Modelle, Aufwand, Ultracode und weitere Modelle
  menue.innerHTML = `
    <div class="menue-griff" aria-hidden="true"></div>
    <div class="menue-kopf">
      <button type="button" class="knopf-icon" data-act="modellmenue-zu" aria-label="Schließen">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button>
      <span class="menue-kopf-titel">Modell</span>
    </div>
    <div class="menue-karte">${alle.filter(([, m]) => !m.aelter).map(zeile).join('')}</div>
    <div class="menue-karte">
      <button type="button" class="menue-zeile" data-act="aufwand-umschalten" aria-expanded="${Boolean(zustand.aufwandOffen)}">
        Aufwand <span class="menue-wert">${maskiere(kurzName(AUFWAENDE[aufwand]))}</span>${pfeil(zustand.aufwandOffen)}
      </button>
      ${zustand.aufwandOffen ? `<div class="menue-unter">${Object.entries(AUFWAENDE).map(([k, a]) => `
        <button type="button" role="menuitemradio" aria-checked="${k === aufwand}" class="menue-punkt mit-haken${k === aufwand ? ' an' : ''}"
          data-act="waehle-aufwand" data-wert="${k}">
          <span class="menue-name">${maskiere(kurzName(a))}</span>
          <span class="menue-text">${maskiere(a.text)}</span>
          ${k === aufwand ? haken : ''}
        </button>`).join('')}</div>` : ''}
    </div>
    <div class="menue-karte">
      <button type="button" role="menuitemcheckbox" aria-checked="${uc && ultracode}" class="menue-zeile" data-act="ultracode-umschalten"${uc ? '' : ' disabled'}>
        Ultracode
        <span class="schalter${uc && ultracode ? ' an' : ''}" aria-hidden="true"><span></span></span>
      </button>
    </div>
    <p class="menue-hinweis">Für große Aufgaben. Bei älteren Modellen nicht verfügbar.</p>
    <div class="menue-karte">
      <button type="button" role="menuitemcheckbox" aria-checked="${MIT_ADVISOR.has(modell) && advisor}" class="menue-zeile" data-act="advisor-umschalten"${MIT_ADVISOR.has(modell) ? '' : ' disabled'}>
        Advisor
        <span class="schalter${MIT_ADVISOR.has(modell) && advisor ? ' an' : ''}" aria-hidden="true"><span></span></span>
      </button>
    </div>
    <p class="menue-hinweis">Fragt bei schwierigen Stellen Fable 5.2 um Rat. Nur mit Opus 5.5 und Sonnet 5.5.</p>
    <div class="menue-karte">
      <button type="button" class="menue-zeile" data-act="weitere-umschalten" aria-expanded="${weitereOffen}">
        Weitere Modelle ${pfeil(weitereOffen)}
      </button>
      ${weitereOffen ? alle.filter(([, m]) => m.aelter).map(zeile).join('') : ''}
    </div>`;
}

async function waehle(art, wert) {
  const id = nutzerId();
  if (art === 'modell' && MODELLE[wert]) zustand.modell = wert;
  if (art === 'aufwand' && AUFWAENDE[wert]) zustand.aufwand = wert;
  if (art === 'websuche') zustand.websuche = Boolean(wert);
  if (art === 'ultracode') zustand.ultracode = Boolean(wert);
  if (art === 'code') zustand.code = Boolean(wert);
  if (art === 'advisor') zustand.advisor = Boolean(wert);
  const neu = {
    modell: zustand.modell, aufwand: zustand.aufwand, websuche: zustand.websuche, ultracode: zustand.ultracode,
    code: zustand.code, advisor: zustand.advisor,
  }[art];
  await speicher.setzeEinstellung(id, art, neu);
  const g = zustand.aktuell;
  if (g?.nachrichten.length) {
    // Gilt im offenen Gespräch ab der nächsten Frage
    g.kontext = { ...g.kontext, [art]: neu };
    await merke(g);
  }
  zeichneModellknopf();
  if (art === 'websuche' || art === 'code') zeichnePlusmenue(true);
  else zeichneModellmenue(true);
}

/* Der runde Knopf rechts: ↑ zum Senden, ■ zum Anhalten und, solange das
 * Feld leer ist, wie bei Claude der Sprachmodus. */
function zeichneSendeknopf() {
  const knopf = $('#senden');
  if (!knopf) return;
  const leer = !$('#frage')?.value.trim() && !zustand.anhaenge.length;
  const laeuftHier = laufHier() || (leer && aufgabeStoppbar());
  const stimme = !laeuftHier && leer && kannHoeren && !istCode();
  knopf.classList.toggle('stopp', Boolean(laeuftHier));
  knopf.classList.toggle('stimme', stimme);
  knopf.setAttribute('aria-label', laeuftHier ? 'Antwort anhalten' : stimme ? 'Sprachmodus' : 'Senden');
  knopf.innerHTML = laeuftHier
    ? '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="7" y="7" width="10" height="10" rx="1.5"/></svg>'
    : stimme
      ? '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 10.5v3M8.5 8v8M12 5.5v13M15.5 8v8M19 10.5v3"/></svg>'
      : '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19V5M6 11l6-6 6 6"/></svg>';
}

/* ---------- Bereich Code: Aufgaben und geplante Aufgaben (aufgaben.js) ---------- */

const AUFGABE_TAKT = Number(globalThis.AUFGABE_TAKT_MS) || 3000;

function istCode() {
  const a = zustand.ansicht;
  return a === 'code' || Boolean(a?.aufgabe);
}

const modellName = (m) => MODELLE[m]?.kurz ?? m;
const gruppeVonIso = (iso) => gruppeVon(Date.parse(iso) || Date.now());

function aufgabenMitWartenden() {
  if (!zustand.aufgaben && !zustand.wartend.length) return null;
  return [...zustand.wartend, ...(zustand.aufgaben ?? [])];
}

function aufgabeVon(id) {
  return aufgabenMitWartenden()?.find((a) => a.sitzung === id);
}

function aufgabeStoppbar() {
  const id = zustand.ansicht?.aufgabe;
  return Boolean(id) && zustand.aufgabeStand.get(id)?.status === 'laeuft';
}

async function codeAnfrage(daten) {
  let token;
  try {
    token = await gueltigesToken();
  } catch {
    token = undefined;
  }
  if (token === null) throw new Error('Die Anmeldung ist abgelaufen. Bitte neu anmelden.');
  if (!token) throw Object.assign(new Error('Dafür braucht es Netz.'), { ohneNetz: true });
  return aufgabenAnfrage({ token, ...daten });
}

function zeichneCode() {
  if (zustand.ansicht === 'code' || zustand.ansicht === 'plaene') zeichneGespraech();
}

async function ladeAufgaben() {
  try {
    const d = await codeAnfrage({ art: 'aufgabe-liste' });
    zustand.aufgaben = d.aufgaben;
    zustand.aufgabenFehler = '';
    await speicher.setzeEinstellung(nutzerId(), 'aufgaben', d.aufgaben);
  } catch (fehler) {
    zustand.aufgabenFehler = fehler.ohneNetz ? 'Ohne Netz siehst du den letzten Stand.' : fehler.message;
    zustand.aufgaben ??= [];
  }
  zeichneCode();
  codeTaktStellen();
}

/* Solange eine Aufgabe läuft und man sie sieht, alle paar Sekunden nachfragen;
 * in der Liste seltener. */
let codeTakt = null;
let codeTaktFuer = '';
function codeTaktStellen() {
  const a = zustand.ansicht;
  let ziel = '';
  let tu = null;
  let ms = AUFGABE_TAKT;
  const st = a?.aufgabe ? zustand.aufgabeStand.get(a.aufgabe) : null;
  // Nach dem Ende noch zweimal: Dateien und Kosten kommen bei Anthropic etwas später an
  if (!document.hidden && st && (st.status === 'laeuft' || (st.status === 'fertig' && st.nachlauf < 2))) {
    ziel = `a:${a.aufgabe}`;
    tu = () => aufgabeAbfragen(a.aufgabe);
    if (st.status !== 'laeuft') ms = AUFGABE_TAKT * 2;
  } else if (!document.hidden && a === 'code' && (zustand.aufgaben ?? []).some((x) => x.status === 'laeuft')) {
    ziel = 'liste';
    tu = ladeAufgaben;
    ms = AUFGABE_TAKT * 4;
  }
  if (ziel && ziel === codeTaktFuer) return;
  clearTimeout(codeTakt);
  codeTaktFuer = ziel;
  if (tu) {
    codeTakt = setTimeout(() => {
      codeTaktFuer = '';
      tu();
    }, ms);
  }
}

const abfragen = new Set();
async function aufgabeAbfragen(id) {
  if (abfragen.has(id) || id.startsWith('lokal-')) return;
  abfragen.add(id);
  const alt = zustand.aufgabeStand.get(id);
  let geaendert = true;
  try {
    const d = await codeAnfrage({ art: 'aufgabe-stand', sitzung: id, nach: alt?.ereignisse.at(-1)?.id ?? '' });
    geaendert = !alt || d.ereignisse.length > 0 || d.status !== alt.status || (d.dateien?.length ?? 0) !== (alt.dateien?.length ?? 0);
    zustand.aufgabeStand.set(id, {
      ...d, ereignisse: [...(alt?.ereignisse ?? []), ...d.ereignisse], dateien: d.dateien ?? alt?.dateien,
      nachlauf: d.status === 'laeuft' || alt?.status === 'laeuft' ? 0 : (alt?.nachlauf ?? 0) + 1,
    });
    const auf = zustand.aufgaben?.find((x) => x.sitzung === id);
    if (auf) {
      auf.status = d.status;
      auf.kosten = d.kosten;
    }
  } catch (fehler) {
    zustand.aufgabeStand.set(id, {
      ereignisse: [], offen: [], ...alt,
      status: fehler.ohneNetz ? 'ohne-netz' : alt?.status ?? 'fehler',
      meldung: fehler.ohneNetz ? 'Ohne Netz siehst du den letzten Stand. Es geht weiter, sobald du wieder online bist.' : fehler.message,
    });
  } finally {
    abfragen.delete(id);
  }
  if (zustand.ansicht?.aufgabe === id && geaendert) {
    zeichneGespraech();
    zeichneSendeknopf();
  }
  codeTaktStellen();
}

function codeOeffnen(ansicht) {
  zustand.ansicht = ansicht;
  zustand.aktuell = null;
  zustand.inkognito = false;
  zeigeArtefakt(null);
  leiste(false);
  zeichneListe();
  zeichneGespraech();
  if (ansicht?.aufgabe) aufgabeAbfragen(ansicht.aufgabe);
  if (ansicht === 'code') {
    ladeAufgaben();
    wartendeSenden();
  }
  codeTaktStellen();
}

async function merkeWartende() {
  await speicher.setzeEinstellung(nutzerId(), 'aufgabenWartend', zustand.wartend);
}

/* Ohne Netz gestartete Aufgaben gehen los, sobald wieder Netz da ist – jede
 * genau einmal (Fassung 26, 31.12.2026): Jeder Versuch trägt die Kennung vom
 * ersten. Ging der doch durch und nur seine Antwort kam nicht an, oder ging die
 * App in dem Moment zu, gibt die Funktion die Aufgabe zurück, die schon läuft
 * (supabase/functions/amy-chat/agenten.ts). Bis Fassung 25 startete sie dann
 * ein zweites Mal. */
const AUFGABE_NOCHMAL = Number(globalThis.AUFGABE_NOCHMAL_MS) || 15_000;
let nochmalUhr = 0;
let sendetWartende = false;
async function wartendeSenden() {
  if (sendetWartende || !zustand.wartend.length || !sitzung()) return;
  sendetWartende = true;
  clearTimeout(nochmalUhr);
  try {
    for (const w of [...zustand.wartend]) {
      // Während die vorige hinausging, kann hier „Nicht senden“ getippt worden sein
      if (!zustand.wartend.some((x) => x.sitzung === w.sitzung)) continue;
      let d;
      try {
        // Einträge aus Fassung 25 haben noch keine Kennung, ihre Nummer auf dem Gerät tut es auch
        d = await codeAnfrage({ ...w.daten, kennung: w.daten.kennung ?? w.sitzung });
      } catch (fehler) {
        if (fehler.ohneNetz) break;
        if (fehler.spaeter) {
          // Offen, ob sie schon läuft: Sie bleibt stehen und fragt gleich wieder
          nochmalSpaeter();
          continue;
        }
        zustand.aufgabenFehler = `„${w.titel}“ ließ sich nicht starten: ${fehler.message}`;
      }
      zustand.wartend = zustand.wartend.filter((x) => x.sitzung !== w.sitzung);
      await merkeWartende();
      if (d) {
        // Lief sie schon, ist sie vielleicht auch schon fertig
        zustand.aufgaben = [{ sitzung: d.sitzung, titel: d.titel, modell: w.modell, erstellt: d.erstellt ?? new Date().toISOString(),
          status: d.status ?? 'laeuft', kosten: 0, archiviert: false, plan: null }, ...(zustand.aufgaben ?? []).filter((x) => x.sitzung !== d.sitzung)];
      }
      if (zustand.ansicht?.aufgabe === w.sitzung) {
        codeOeffnen(d ? { aufgabe: d.sitzung } : 'code');
      }
    }
  } finally {
    sendetWartende = false;
  }
  zeichneCode();
}

function nochmalSpaeter() {
  clearTimeout(nochmalUhr);
  nochmalUhr = setTimeout(wartendeSenden, AUFGABE_NOCHMAL);
}

async function aufgabeStarten(text) {
  const { modell, aufwand } = aktuelleWahl();
  const daten = { art: 'aufgabe-start', kennung: neueId(), text, modell, aufwand, ueberMich: zustand.ueberMich, datum: heute() };
  try {
    const d = await codeAnfrage(daten);
    zustand.aufgaben = [{ sitzung: d.sitzung, titel: d.titel, modell, erstellt: new Date().toISOString(),
      status: 'laeuft', kosten: 0, archiviert: false, plan: null }, ...(zustand.aufgaben ?? [])];
    codeOeffnen({ aufgabe: d.sitzung });
  } catch (fehler) {
    if (!fehler.ohneNetz && !fehler.spaeter) {
      zustand.aufgabenFehler = fehler.message;
      $('#frage').value = text;
      zeichneCode();
      return;
    }
    if (fehler.spaeter) nochmalSpaeter();
    const w = { sitzung: `lokal-${neueId()}`, titel: titelAus(text), text, daten, modell,
      erstellt: new Date().toISOString(), status: 'offline', kosten: 0, archiviert: false, plan: null };
    zustand.wartend.unshift(w);
    await merkeWartende();
    codeOeffnen({ aufgabe: w.sitzung });
  }
}

/* Ein Schritt an einer laufenden Aufgabe: Nachricht, Stopp, Erlauben. Danach
 * sofort den neuen Stand holen. */
async function aufgabeSchritt(id, daten, { text } = {}) {
  const st = zustand.aufgabeStand.get(id);
  try {
    await codeAnfrage({ sitzung: id, ...daten });
    if (st) {
      st.meldung = '';
      if (daten.art !== 'aufgabe-stopp') {
        st.status = 'laeuft';
        st.offen = [];
      }
    }
  } catch (fehler) {
    if (text) $('#frage').value = text;
    if (st) st.meldung = fehler.message;
  }
  zeichneGespraech();
  zeichneSendeknopf();
  aufgabeAbfragen(id);
}

const anAufgabeSenden = (id, text) => aufgabeSchritt(id, { art: 'aufgabe-senden', text }, { text });
const aufgabeStoppen = (id) => aufgabeSchritt(id, { art: 'aufgabe-stopp' });

async function aufgabeDatei(id, datei) {
  try {
    const d = await codeAnfrage({ art: 'aufgabe-datei', sitzung: id, datei });
    const bytes = Uint8Array.from(atob(d.daten), (c) => c.charCodeAt(0));
    const url = URL.createObjectURL(new Blob([bytes], { type: d.typ || 'application/octet-stream' }));
    const a = Object.assign(document.createElement('a'), { href: url, download: d.name });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 60_000);
  } catch (fehler) {
    const st = zustand.aufgabeStand.get(id);
    if (st) st.meldung = fehler.message;
    zeichneGespraech();
  }
}

async function ladePlaene() {
  try {
    zustand.plaene = (await codeAnfrage({ art: 'plan-liste' })).plaene;
    zustand.plaeneFehler = '';
  } catch (fehler) {
    zustand.plaeneFehler = fehler.message;
    zustand.plaene ??= [];
  }
  zeichneCode();
}

async function planSchritt(daten) {
  try {
    const d = await codeAnfrage(daten);
    zustand.plaeneFehler = '';
    if (d.plan) zustand.plaene = (zustand.plaene ?? []).map((p) => (p.id === d.plan.id ? d.plan : p));
    return d;
  } catch (fehler) {
    zustand.plaeneFehler = fehler.message;
    zeichneCode();
    return null;
  }
}

/* ---------- Sprechen (sprache.js) ---------- */

let diktat = null;

/* Mikrofon im Eingabefeld: Gesprochenes kommt als Text ins Feld. */
function diktieren() {
  if (diktat) {
    diktat.stopp();
    return;
  }
  const feld = $('#frage');
  const knopf = $('#knopf-diktat');
  const vorher = feld.value.trim() ? `${feld.value.trimEnd()} ` : '';
  knopf?.classList.add('an');
  knopf?.setAttribute('aria-pressed', 'true');
  zeigeAnhangFehler('');
  diktat = hoere({
    dauernd: true,
    beiText: (text) => {
      feld.value = vorher + text;
      passeHoeheAn(feld);
      zeichneSendeknopf();
    },
    beiEnde: (fehler) => {
      diktat = null;
      knopf?.classList.remove('an');
      knopf?.setAttribute('aria-pressed', 'false');
      if (fehler === 'not-allowed' || fehler === 'service-not-allowed') {
        zeigeAnhangFehler('Kein Zugriff aufs Mikrofon. Erlaube es in den Einstellungen des Browsers.');
      } else if (fehler === 'network') {
        zeigeAnhangFehler('Diktieren braucht Internet.');
      }
      if (!grob) feld.focus();
    },
  });
}

let sprachLauf = null;

function sprachZustand(zustandName, status, text = '') {
  const dialog = $('#sprachmodus');
  if (!dialog || !sprachLauf) return;
  sprachLauf.zustand = zustandName;
  dialog.querySelector('.sprach-kugel').dataset.zustand = zustandName;
  dialog.querySelector('#sprach-status').textContent = status;
  dialog.querySelector('#sprach-text').textContent = text;
}

/* Der Text der letzten Antwort, ohne Werkzeuge */
function letzteAntwort(g) {
  const n = g?.nachrichten || [];
  if (!n.length || n.at(-1).role !== 'assistant') return '';
  const von = frageVor(n, n.length - 1) + 1;
  return n.slice(von).filter((m) => m.role === 'assistant').map((m) => textAus(m.content)).join('\n\n').trim();
}

/* Sprachmodus wie bei Claude: zuhören, fragen, vorlesen, wieder zuhören. */
function starteSprachmodus() {
  const dialog = $('#sprachmodus');
  if (!dialog || sprachLauf) return;
  sprechenFreischalten();
  dialog.innerHTML = `
    <div class="sprach-in">
      <button type="button" class="knopf-kreis sprach-zu" data-act="sprache-zu" aria-label="Sprachmodus beenden">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button>
      <button type="button" class="sprach-kugel" data-act="sprach-kugel" aria-label="Zuhören oder unterbrechen"><span></span></button>
      <p class="sprach-status" id="sprach-status" role="status"></p>
      <p class="sprach-text" id="sprach-text"></p>
      ${kannSprechen ? '' : '<p class="klein">Vorlesen kann dieser Browser nicht; die Antwort steht im Chat.</p>'}
    </div>`;
  dialog.showModal();
  dialog.addEventListener('close', beendeSprachmodus, { once: true });
  sprachLauf = { aktiv: true, hoeren: null, zustand: '' };
  zuhoeren();
}

function zuhoeren() {
  if (!sprachLauf?.aktiv) return;
  let gehoert = '';
  sprachZustand('hoert', 'Ich höre zu …');
  sprachLauf.hoeren = hoere({
    beiText: (text) => {
      gehoert = text;
      sprachZustand('hoert', 'Ich höre zu …', text);
    },
    beiEnde: async (fehler) => {
      if (!sprachLauf?.aktiv) return;
      sprachLauf.hoeren = null;
      if (fehler) {
        sprachZustand('pause', fehler === 'not-allowed' || fehler === 'service-not-allowed'
          ? 'Kein Zugriff aufs Mikrofon. Erlaube es in den Einstellungen des Browsers.'
          : fehler === 'network' ? 'Sprechen braucht Internet.' : 'Das hat nicht geklappt. Tippe auf den Kreis.');
        return;
      }
      if (!gehoert.trim()) {
        sprachZustand('pause', 'Tippe auf den Kreis und sprich.');
        return;
      }
      sprachZustand('denkt', 'Claude denkt nach …', gehoert);
      await senden(gehoert.trim());
      if (!sprachLauf?.aktiv) return;
      const antwort = letzteAntwort(zustand.aktuell);
      if (!antwort) {
        sprachZustand('pause', zustand.laeufe.has(zustand.aktuell?.id)
          ? 'Das dauert länger. Die Antwort kommt gleich im Chat.'
          : 'Darauf kam keine Antwort. Tippe auf den Kreis und versuch es noch mal.');
        return;
      }
      sprachZustand('spricht', 'Claude spricht …', '');
      await sprich(antwort);
      zuhoeren();
    },
  });
}

/* Antippen: zuhören, Zuhören beenden oder Vorlesen unterbrechen */
function sprachKugel() {
  if (!sprachLauf) return;
  if (sprachLauf.zustand === 'hoert') sprachLauf.hoeren?.stopp();
  else if (sprachLauf.zustand === 'spricht') schweige();
  else if (sprachLauf.zustand === 'pause') zuhoeren();
}

function beendeSprachmodus() {
  if (!sprachLauf) return;
  sprachLauf.aktiv = false;
  sprachLauf.hoeren?.abbrechen();
  sprachLauf = null;
  schweige();
  const dialog = $('#sprachmodus');
  if (dialog?.open) dialog.close();
}

function neuesGespraech() {
  const projekt = zustand.ansicht?.projekt ? aktuellesProjekt() : null;
  // Inkognito: nicht gespeichert, ohne Gedächtnis (wie bei Claude)
  const inkognito = zustand.inkognito && !zustand.ansicht;
  const gedaechtnisAn = zustand.gedaechtnisAn && !inkognito;
  return {
    ...(projekt ? { projekt: projekt.id } : {}),
    ...(inkognito ? { inkognito: true } : {}),
    id: neueId(),
    nutzer: nutzerId(),
    titel: '',
    erstellt: Date.now(),
    geaendert: Date.now(),
    // Wird hier festgehalten und danach nie mehr geändert (siehe store.js).
    kontext: {
      ueberMich: zustand.ueberMich, datum: heute(), modell: zustand.modell, aufwand: zustand.aufwand,
      websuche: zustand.websuche,
      code: zustand.code,
      ultracode: zustand.ultracode,
      ...(zustand.advisor ? { advisor: true } : {}),
      // Wie bei Claude: Was es sich gemerkt hat, weiß es in jedem neuen Gespräch
      gedaechtnisAn,
      gedaechtnis: gedaechtnisAn ? (zustand.erinnerungen || []).map((e) => e.text) : [],
      ...(projekt ? { projekt: projektKontext(projekt) } : {}),
    },
    nachrichten: [],
    verbrauch: [],
  };
}

let schreibt = 0; // so viele Gespräche werden gerade gespeichert; solange lädt die App nicht neu (darfNeuLaden)
async function merke(g) {
  g.geaendert = Date.now();
  // Ein Inkognito-Chat lebt nur, solange er offen ist
  if (g.inkognito) return;
  schreibt += 1;
  try {
    await speicher.speichereGespraech(g);
  } finally {
    schreibt -= 1;
  }
  const rest = zustand.gespraeche.filter((x) => x.id !== g.id);
  zustand.gespraeche = [g, ...rest];
  zeichneListe();
}

async function senden(text, anhaenge = []) {
  if (zustand.ansicht === 'code') return aufgabeStarten(text);
  if (zustand.ansicht?.aufgabe) return anAufgabeSenden(zustand.ansicht.aufgabe, text);
  let g = zustand.aktuell;
  // „Neues Artefakt“ unten auf der Seite Artefakte
  if (zustand.ansicht === 'artefakte') text = `Erstelle dafür ein Artefakt: ${text}`;
  if (!g || zustand.ansicht) {
    g = neuesGespraech();
    zustand.aktuell = g;
    zustand.ansicht = null;
  }
  if (zustand.laeufe.has(g.id)) return;
  if (zustand.hinweis?.id === g.id) zustand.hinweis = null;
  g.nachrichten.push({ role: 'user', content: inhaltMit(text, anhaenge) });
  if (!g.titel) g.titel = titelAus(text, anhaenge);
  await merke(g);
  await antwortHolen(g);
}

/* Gibt es das Gespräch noch? Es kann gelöscht worden sein, während die
 * Antwort lief, oder die Person hat sich abgemeldet. Dann nicht speichern,
 * sonst käme es zurück. */
function gibtEs(g) {
  if (g.inkognito) return g.nutzer === nutzerId() && zustand.aktuell === g;
  return g.nutzer === nutzerId() && zustand.gespraeche.some((x) => x.id === g.id);
}

/* Die Umgebung vom letzten Mal, solange sie noch ein paar Minuten gilt
 * (sie läuft nach etwa einer Stunde ab). */
function containerFuer(g) {
  const c = g.container;
  if (!c?.id) return undefined;
  return c.bis && Date.parse(c.bis) - Date.now() > 2 * 60_000 ? c.id : undefined;
}

async function antwortHolen(g) {
  const lauf = {
    ctrl: new AbortController(), text: '', denkt: false, versteckt: document.hidden,
    start: Date.now(), kennung: Math.random().toString(36).slice(2, 10),
    modell: g.kontext?.modell, aufwand: g.kontext?.aufwand,
  };
  zustand.laeufe.set(g.id, lauf);
  zeichneGespraech({ ansEnde: true });

  let token;
  try {
    token = await gueltigesToken();
  } catch (fehler) {
    token = undefined;
    zustand.hinweis = { id: g.id, text: fehler.message, nochmal: true };
  }
  if (token === null) {
    await abgemeldet('Die Anmeldung ist abgelaufen. Bitte neu anmelden.');
    return;
  }

  let weiter = false;
  if (token) {
    try {
      // Läuft schon ein Auftrag im Hintergrund (etwa nach einem Neustart),
      // gleich dort nachfragen.
      let fertig = g.hintergrund ? { hintergrund: g.hintergrund.stapel } : await frage({
        token,
        kontext: g.kontext,
        nachrichten: g.nachrichten,
        container: containerFuer(g),
        signal: lauf.ctrl.signal,
        beiEreignis: (e) => {
          if (e.t === 'denkt') lauf.denkt = true;
          if (e.t === 'gedanke') lauf.gedanken = (lauf.gedanken || '') + e.d;
          if (e.t === 'berater') lauf.berater = true;
          if (e.t === 'helfer') Object.assign(lauf, { helfer: e.n, helferFertig: 0 });
          if (e.t === 'helfer-fertig') lauf.helferFertig = (lauf.helferFertig || 0) + 1;
          if (e.t === 'text') lauf.helfer = 0;
          if (e.t === 'sucht' || e.t === 'liest' || e.t === 'artefakt' || e.t === 'rechnet') lauf.werkzeug = e.t;
          if (e.t === 'gemerkt' || e.t === 'vergessen') {
            lauf.werkzeug = null;
            ladeGedaechtnis();
          }
          if (e.t === 'text') {
            lauf.text += e.d;
            lauf.berater = false;
            lauf.werkzeug = null;
          }
          zeichneLaufendBald();
        },
      });
      if (fertig.hintergrund) {
        if (!g.hintergrund) {
          // Schon fertige Werkzeugrunden gehören ins Gespräch; der live
          // angefangene Text wird verworfen, die Antwort kommt neu und ganz.
          anhaengen(g, fertig.nachrichten || []);
          Object.assign(lauf, { text: '', gedanken: '', denkt: false, werkzeug: null, berater: false });
          g.hintergrund = { stapel: fertig.hintergrund, seit: Date.now() };
          if (gibtEs(g)) await merke(g);
        }
        fertig = await imHintergrund(g, lauf);
        delete g.hintergrund;
        weiter = fertig.status === 'weiter';
        if ((fertig.ereignisse || []).some((e) => e.t === 'gemerkt' || e.t === 'vergessen')) ladeGedaechtnis();
      }
      if (Array.isArray(fertig.nachrichten) && fertig.nachrichten.length) {
        anhaengen(g, fertig.nachrichten);
      } else if (Array.isArray(fertig.inhalt) && fertig.inhalt.length) {
        g.nachrichten.push({ role: 'assistant', content: fertig.inhalt });
      }
      // Code ausführen: dieselbe Umgebung beim nächsten Mal, und was der Code
      // erzeugt hat (Diagramme, Dateien), liegt mit dem Gespräch auf dem Gerät
      if (fertig.container) g.container = { id: fertig.container, bis: fertig.containerBis || null };
      if (Array.isArray(fertig.dateien) && fertig.dateien.length) {
        g.dateien = { ...g.dateien };
        for (const d of fertig.dateien) {
          if (d?.file_id) g.dateien[d.file_id] = { name: String(d.name || 'datei'), medienTyp: String(d.medienTyp || ''), ...(d.daten ? { daten: d.daten } : {}) };
        }
      }
      g.verbrauch.push({ zeit: Date.now(), usd: kostenUSD(fertig.nutzung, fertig.modell) * (fertig.rabatt || 1) });
      ladeGuthaben();
      if (fertig.stop === 'max_tokens') {
        zustand.hinweis = { id: g.id, text: 'Die Antwort war zu lang und wurde abgeschnitten. Schreib „weiter“, dann setzt Claude fort.' };
      } else if (fertig.stop === 'refusal') {
        zustand.hinweis = { id: g.id, text: 'Diese Anfrage wurde aus Sicherheitsgründen nicht beantwortet.' };
      }
    } catch (fehler) {
      // Ein Auftrag im Hintergrund: Bei „Stopp“ oder Löschen abbrechen, beim
      // Abmelden weiterlaufen lassen (er kommt nach der Anmeldung an).
      if (g.hintergrund && !(fehler instanceof Abbruch && lauf.abmelden)) {
        if (fehler instanceof Abbruch) hintergrundAbbrechen(g.hintergrund.stapel);
        delete g.hintergrund;
      }
      // Was bis dahin angekommen ist, bleibt als Antwort stehen.
      const teil = lauf.text.trim();
      if (teil) g.nachrichten.push({ role: 'assistant', content: [{ type: 'text', text: lauf.text }] });
      if (fehler.status === 401) {
        if (gibtEs(g)) await merke(g);
        await abgemeldet('Die Anmeldung ist abgelaufen. Bitte neu anmelden.');
        return;
      }
      melde(lauf, fehler instanceof Abbruch ? 'stopp' : 'fehler', [
        fehler instanceof Abbruch ? '' : `text=${fehler.message}`,
        fehler.status ? `status=${fehler.status}` : '',
        `zeichen=${lauf.text.length}`, `war-versteckt=${!!lauf.versteckt}`, `jetzt-versteckt=${document.hidden}`,
        `online=${navigator.onLine}`, g.hintergrund || lauf.hintergrund ? 'hintergrund' : 'live',
      ].filter(Boolean).join(' '));
      if (!(fehler instanceof Abbruch) && lauf.versteckt && !teil) {
        // Das Handy hat die Verbindung gekappt, während die App im Hintergrund
        // war: noch einmal fragen, sobald sie wieder offen ist (siehe unten).
        zustand.hinweis = {
          id: g.id, nochmal: true, automatisch: true,
          text: 'Die App war im Hintergrund, dabei ist die Verbindung abgerissen. Ich frage gleich noch einmal.',
        };
      } else if (!(fehler instanceof Abbruch)) {
        zustand.hinweis = { id: g.id, text: fehler.message, nochmal: !teil };
      }
    }
  }

  if (zustand.laeufe.get(g.id) === lauf) zustand.laeufe.delete(g.id);
  if (!gibtEs(g)) return;
  await merke(g);
  // Werkzeug benutzt oder pausiert: gleich weiter im Hintergrund
  if (weiter) {
    antwortHolen(g);
    return;
  }
  if (zustand.aktuell?.id === g.id) zeichneGespraech();
  if (!document.hidden) nachholen();
}

/* Neue Nachrichten ans Gespräch hängen – mit eigenen Werkzeugen (Gedächtnis,
 * Artefakt) mehrere. Ein neues Artefakt geht wie bei Claude gleich auf. */
function anhaengen(g, nachrichten) {
  const vorher = g.nachrichten.length;
  for (const n of nachrichten) g.nachrichten.push({ role: n.role, content: n.content });
  const neu = artefakteIn(g.nachrichten).filter((a) => a.index >= vorher).at(-1);
  if (neu && zustand.aktuell?.id === g.id) zustand.artefakt = { index: neu.index, nr: neu.nr };
}

/* Fragt alle paar Sekunden nach, bis der Auftrag fertig ist. Ohne Netz oder
 * wenn der Server hakt, einfach weiter warten. */
async function imHintergrund(g, lauf) {
  lauf.hintergrund = g.hintergrund.seit;
  for (;;) {
    if (lauf.ctrl.signal.aborted) throw new Abbruch('abgebrochen');
    let stand = null;
    try {
      const token = await gueltigesToken();
      if (token === null) throw Object.assign(new Error('Die Anmeldung ist abgelaufen. Bitte neu anmelden.'), { status: 401 });
      stand = await hintergrundAbfragen({ token, stapel: g.hintergrund.stapel, signal: lauf.ctrl.signal });
      lauf.ohneNetz = false;
    } catch (fehler) {
      if (fehler instanceof Abbruch || fehler.status === 401 || lauf.ctrl.signal.aborted) {
        throw fehler instanceof Abbruch || fehler.status === 401 ? fehler : new Abbruch('abgebrochen');
      }
      lauf.ohneNetz = !navigator.onLine;
    }
    if (stand?.status === 'fehler') throw new Error(stand.text || 'Im Hintergrund ging etwas schief.');
    if (stand && stand.status !== 'laeuft') return stand;
    zeichneLaufendBald();
    await new Promise((gut) => {
      const t = setTimeout(gut, HINTERGRUND_TAKT);
      lauf.ctrl.signal.addEventListener('abort', () => { clearTimeout(t); gut(); }, { once: true });
      // Kommt das Netz zurück, gleich nachfragen
      addEventListener('online', () => { clearTimeout(t); gut(); }, { once: true });
    });
  }
}

async function hintergrundAbbrechen(stapel) {
  try {
    const token = await gueltigesToken();
    if (token) await hintergrundAbfragen({ token, stapel, art: 'hintergrund-abbrechen' });
  } catch {
    // Ohne Netz läuft er eben zu Ende; die Antwort kommt dann nicht mehr an.
  }
}

/* Eine im Hintergrund abgerissene Antwort noch einmal holen – einmal, und
 * erst, wenn die App wieder sichtbar ist. */
function nachholen() {
  const h = zustand.hinweis;
  if (!h?.automatisch || document.hidden) return;
  const g = zustand.gespraeche.find((x) => x.id === h.id);
  zustand.hinweis = null;
  if (g && ohneAntwort(g)) antwortHolen(g);
}

document.addEventListener('visibilitychange', () => {
  for (const lauf of zustand.laeufe.values()) {
    if (document.hidden) lauf.versteckt = true;
    melde(lauf, document.hidden ? 'app-verlassen' : 'app-zurueck', `zeichen=${lauf.text.length}`);
  }
  if (!document.hidden) nachholen();
  // Fassung 23: Zurückkommen zählt als geöffnet (ladeGuthaben)
  daGewesen();
  codeTaktStellen();
  if (!document.hidden && zustand.ansicht?.aufgabe) aufgabeAbfragen(zustand.ansicht.aufgabe);
});

addEventListener('online', () => {
  wartendeSenden();
  // Was ohne Netz gemerkt wurde (wann die App offen war), geht jetzt mit
  daGewesen({ sofort: true });
  if (zustand.ansicht?.aufgabe) aufgabeAbfragen(zustand.ansicht.aufgabe);
  if (zustand.ansicht === 'code') ladeAufgaben();
});

/* Für das Protokoll der Funktion: was auf dem Gerät mit einer Antwort
 * passiert ist, nie Inhalte. Klappt das Senden nicht (kein Netz), wird es
 * gemerkt und beim nächsten Mal mitgeschickt. */
const offeneMeldungen = [];
async function melde(lauf, ereignis, detail) {
  const meldung = {
    lauf: lauf.kennung, modell: lauf.modell, aufwand: lauf.aufwand, ereignis,
    detail: `${detail} nach=${Math.round((Date.now() - lauf.start) / 1000)}s`,
  };
  offeneMeldungen.push(meldung);
  if (melde.sendet) return;
  melde.sendet = true;
  try {
    await meldungenSenden();
  } finally {
    melde.sendet = false;
  }
}
async function meldungenSenden() {
  let token;
  try {
    token = await gueltigesToken();
  } catch {
    return;
  }
  if (!token) return;
  while (offeneMeldungen.length) {
    const m = offeneMeldungen[0];
    try {
      await protokollSenden({ token, ...m });
    } catch {
      return;
    }
    offeneMeldungen.shift();
  }
}

/* ---------- Einstellungen ---------- */

/* ---------- Gedächtnis ---------- */

async function ladeGedaechtnis({ art, id } = {}) {
  let token;
  try {
    token = await gueltigesToken();
  } catch {
    return;
  }
  if (!token) return;
  try {
    zustand.erinnerungen = await gedaechtnis({ token, ...(art ? { art } : {}), ...(id === undefined ? {} : { id }) });
  } catch {
    if (zustand.erinnerungen === null) zustand.erinnerungen = [];
  }
  const liste = $('#gedaechtnis-liste');
  if (liste) liste.innerHTML = gedaechtnisHtml();
}

function gedaechtnisHtml() {
  const e = zustand.erinnerungen;
  if (e === null) return '<p class="klein">Wird geladen …</p>';
  if (!e.length) return '<p class="klein">Noch nichts gemerkt.</p>';
  return `<ul class="erinnerungen">${e.map((x) => `<li><span>${maskiere(x.text)}</span>
    <button type="button" class="knopf-icon" data-act="vergiss" data-id="${x.id}" aria-label="Vergessen">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button></li>`).join('')}</ul>
    <button type="button" class="knopf-leise" data-act="alles-vergessen">Alles vergessen</button>`;
}

/* ---------- API-Guthaben ---------- */

/* Die Abfrage ist zugleich das Lebenszeichen der App: Die Funktion merkt
 * sich die Zeit, Tobis Übersicht zeigt daraus, wann die App benutzt wird.
 *
 * Fassung 23 (29.12.2026) – Tobi: „Eigentlich hat sie die app eben benutzt“,
 * in der Übersicht stand der 27.12. Abgefragt wurde nur beim Laden der Seite,
 * nach einer Antwort und in den Einstellungen. Das iPhone hält die App aber
 * tagelang im Speicher: Holt Amy sie nach vorn und liest oder tippt nur, lädt
 * nichts neu, und es kam nichts an. Jetzt auch beim Zurückkommen und alle
 * fünf Minuten, solange die App vorn ist und jemand tippt oder blättert.
 * Ohne Netz merkt sie sich die Zeit (je Konto, höchstens 50) und schickt sie
 * mit der nächsten Abfrage nach; vergessen wird sie erst, wenn die Funktion
 * sie bestätigt hat (`nachgetragen`). */
const OFFEN_TAKT = 5 * 60_000;
const GUTHABEN_PAUSE = 120_000;
const BESUCHE_MAX = 50;

async function gemerkteBesuche(id) {
  try {
    const liste = await speicher.holeEinstellung(id, 'besuche');
    return Array.isArray(liste) ? liste.filter((z) => typeof z === 'string') : [];
  } catch {
    return [];
  }
}

async function besuchMerken(id, zeit) {
  if (!id) return;
  try {
    await speicher.setzeEinstellung(id, 'besuche', [...(await gemerkteBesuche(id)), zeit].slice(-BESUCHE_MAX));
  } catch {
    // Speicher voll oder gesperrt: dann fehlt diese eine Zeit
  }
}

/* Holt den Stand höchstens alle zwei Minuten (die Funktion selbst fragt
 * Anthropic höchstens alle fünf). */
async function ladeGuthaben({ sofort = false } = {}) {
  if (!sofort && zustand.guthabenZeit && Date.now() - zustand.guthabenZeit < GUTHABEN_PAUSE) return;
  zustand.guthabenZeit = Date.now();
  const zeit = new Date().toISOString();
  const id = nutzerId();
  let token;
  try {
    token = await gueltigesToken();
  } catch {
    // Ohne Netz ließ sich die Anmeldung nicht auffrischen
    await besuchMerken(id, zeit);
    return;
  }
  if (!token) return;
  const nachtrag = await gemerkteBesuche(id);
  const stand = await verbrauchHolen({ token, nachtrag });
  if (stand.netz) {
    await besuchMerken(id, zeit);
    // Der zuletzt gezeigte Stand bleibt stehen
    if (zustand.guthaben) return;
  } else if (typeof stand.nachgetragen === 'number' && nachtrag.length) {
    // Was inzwischen dazukam, bleibt
    const rest = (await gemerkteBesuche(id)).filter((z) => !nachtrag.includes(z));
    try {
      await speicher.setzeEinstellung(id, 'besuche', rest);
    } catch {
      // dann kommen sie noch einmal mit; doppelte Zeiten ändern in der Übersicht nichts
    }
  }
  zustand.guthaben = stand;
  zeichneGuthaben();
}

/* Wieder vorn – auch aus dem Speicher des Handys, ohne dass die Seite neu
 * lädt – oder immer noch vorn. Nicht im Hintergrund: Da benutzt sie niemand.
 * Im Takt nur, wenn seit dem letzten Mal getippt oder geblättert wurde: Eine
 * App, die bloß offen daliegt, ist nicht benutzt. */
let bewegt = false;
for (const art of ['pointerdown', 'keydown', 'touchstart', 'scroll']) {
  addEventListener(art, () => { bewegt = true; }, { capture: true, passive: true });
}

function daGewesen({ sofort = false, takt = false } = {}) {
  if (document.hidden || !sitzung()) return;
  if (takt && !bewegt) return;
  bewegt = false;
  ladeGuthaben({ sofort });
}
setInterval(() => daGewesen({ takt: true }), OFFEN_TAKT);
addEventListener('pageshow', (e) => { if (e.persisted) daGewesen(); });

function guthabenHtml(g, { ausfuehrlich = false } = {}) {
  if (!g) return ausfuehrlich ? '<p class="klein">Wird geladen …</p>' : '';
  if (!g.verfuegbar) {
    return ausfuehrlich ? '<p class="klein">Gerade nicht abrufbar.</p>' : '';
  }
  const p = Math.max(0, g.prozent);
  const stufe = p >= 90 ? ' knapp' : p >= 70 ? ' warn' : '';
  const prozent = p.toLocaleString('de-DE', { maximumFractionDigits: p < 10 ? 1 : 0 });
  const balken = `<div class="guthaben-balken${stufe}" role="progressbar" aria-valuemin="0" aria-valuemax="100"
      aria-valuenow="${Math.min(100, Math.round(p))}" aria-label="API-Guthaben verbraucht"><span style="width:${Math.min(100, p)}%"></span></div>`;
  if (!ausfuehrlich) {
    return `<div class="guthaben"><div class="guthaben-zeile"><span>API-Guthaben</span><strong>${prozent} % verbraucht</strong></div>${balken}</div>`;
  }
  const seit = new Date(`${g.seit}T00:00:00Z`).toLocaleDateString('de-DE', { day: 'numeric', month: 'long' });
  return `<div class="guthaben">${balken}
    <p><strong>${prozent} %</strong> verbraucht: ${alsDollar(g.usd)} von ${alsDollar(g.guthaben)} seit ${seit}.</p>
    ${aufteilung(g.apps)}
    <p class="klein">Gezählt wird, was diese App und Boxenstopp verbrauchen, auf allen Geräten
      zusammen; andere Apps am selben API-Zugang sind nicht dabei. Ist das Guthaben
      aufgebraucht, geht es im nächsten Monat weiter.</p></div>`;
}

const APP_NAMEN = { fragmal: 'Frag mal', boxenstopp: 'Boxenstopp' };

/* „davon Frag mal 1,20 $, Boxenstopp 3,40 $“, das Teuerste zuerst. */
function aufteilung(apps) {
  const teile = Object.entries(apps || {}).filter(([, usd]) => usd >= 0.005).sort((a, b) => b[1] - a[1]);
  if (teile.length < 2) return '';
  return `<p class="klein">davon ${teile.map(([app, usd]) =>
    `${maskiere(APP_NAMEN[app] || app)} ${alsDollar(usd)}`).join(', ')}</p>`;
}

function zeichneGuthaben() {
  const leiste = $('#guthaben-leiste');
  if (leiste) leiste.innerHTML = guthabenHtml(zustand.guthaben);
  const einst = $('#guthaben-einst');
  if (einst) einst.innerHTML = guthabenHtml(zustand.guthaben, { ausfuehrlich: true });
}

function verbrauchDiesenMonat() {
  const jetzt = new Date();
  const anfang = new Date(jetzt.getFullYear(), jetzt.getMonth(), 1).getTime();
  let summe = 0;
  for (const g of zustand.gespraeche) {
    for (const v of g.verbrauch || []) if (v.zeit >= anfang) summe += v.usd;
  }
  return summe;
}

function oeffneEinstellungen() {
  ladeGuthaben();
  const dialog = $('#einstellungen');
  const s = sitzung();
  dialog.innerHTML = `
    <form method="dialog" class="einst">
      <div class="einst-kopf">
        <h2>Über mich</h2>
        <button value="zu" class="knopf-symbol" aria-label="Schließen">
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>
        </button>
      </div>
      <p class="klein">Das bekommt Claude zu Beginn jedes <em>neuen</em> Gesprächs mit:
        etwa wie du heißt, was du machst, was dich interessiert oder wie du Antworten am liebsten hast.
        Laufende Gespräche behalten den Stand, mit dem sie angefangen haben.</p>
      <label class="wahl">Wie soll Claude dich nennen?
        <input id="name" maxlength="40" value="${maskiere(zustand.name)}" autocomplete="given-name"></label>
      <textarea id="ueber-mich" rows="7" maxlength="6000"
        placeholder="Ich heiße …, arbeite als … Ich mag kurze Antworten ohne viel Drumherum.">${maskiere(zustand.ueberMich)}</textarea>
      <div class="reihe">
        <button type="button" class="knopf-haupt" data-act="ueber-mich-speichern">Speichern</button>
        <span class="gespeichert" role="status"></span>
      </div>

      <h3>Modell und Aufwand</h3>
      <p class="klein">Gilt ab dem nächsten neuen Gespräch. Laufende Gespräche bleiben, wie sie angefangen haben.</p>
      <label class="wahl">Modell
        <select id="wahl-modell">${Object.entries(MODELLE).map(([k, m]) =>
          `<option value="${k}"${k === zustand.modell ? ' selected' : ''}>${m.kurz}</option>`).join('')}</select>
      </label>
      <p class="klein" id="wahl-modell-text">${MODELLE[zustand.modell].zeile}</p>
      <label class="wahl">Aufwand
        <select id="wahl-aufwand">${Object.entries(AUFWAENDE).map(([k, a]) =>
          `<option value="${k}"${k === zustand.aufwand ? ' selected' : ''}>${a.name}</option>`).join('')}</select>
      </label>
      <p class="klein" id="wahl-aufwand-text">${AUFWAENDE[zustand.aufwand].text}</p>

      <h3>Gedächtnis</h3>
      <p class="klein">Wie bei Claude merkt sich Claude Dinge über dich, die in späteren Gesprächen
        wichtig bleiben – von selbst oder wenn du „Merk dir …“ schreibst. Neue Gespräche wissen sie.</p>
      <label class="schalter-zeile">
        <input type="checkbox" id="gedaechtnis-an"${zustand.gedaechtnisAn ? ' checked' : ''}>
        Gedächtnis verwenden
      </label>
      <div id="gedaechtnis-liste">${gedaechtnisHtml()}</div>

      <h3>API-Guthaben diesen Monat</h3>
      <div id="guthaben-einst">${guthabenHtml(zustand.guthaben, { ausfuehrlich: true })}</div>
      <p>Davon in dieser App auf diesem Gerät: <strong>${alsDollar(verbrauchDiesenMonat())}</strong>
        <span class="klein">(geschätzt)</span></p>

      <h3>Konto</h3>
      <p>Angemeldet als ${maskiere(s?.nutzer?.email || '')}</p>
      <p class="klein" id="tobi-sieht">Tobi sieht in seiner Übersicht, zu welchen Uhrzeiten du Frag mal öffnest
        und etwas fragst, und ob eine Antwort geklappt hat oder abgebrochen ist – nicht, was du
        schreibst oder was Claude antwortet.</p>
      <div class="reihe">
        <button type="button" class="knopf-leise" data-act="einfuehrung">Einführung ansehen</button>
        <button type="button" class="knopf-leise" data-act="abmelden">Abmelden</button>
      </div>

      <p class="klein fuss">Die Gespräche liegen nur auf diesem Gerät. Für jede Antwort geht das
        Gespräch über den Server der App an Anthropic; der Server merkt sich nur, was eine Antwort gekostet hat, nichts vom Inhalt.
        Fassung ${FASSUNG}</p>
    </form>`;
  dialog.showModal();
}

/* Modell oder Aufwand gewählt: gleich speichern, gilt fürs nächste neue Gespräch. */
async function speichereWahl(feld) {
  const id = nutzerId();
  if (feld.id === 'wahl-modell' && MODELLE[feld.value]) {
    zustand.modell = feld.value;
    await speicher.setzeEinstellung(id, 'modell', feld.value);
    $('#wahl-modell-text').textContent = MODELLE[feld.value].zeile;
  }
  if (feld.id === 'wahl-aufwand' && AUFWAENDE[feld.value]) {
    zustand.aufwand = feld.value;
    await speicher.setzeEinstellung(id, 'aufwand', feld.value);
    $('#wahl-aufwand-text').textContent = AUFWAENDE[feld.value].text;
  }
  zeichneModellknopf();
}

async function speichereUeberMich() {
  const feld = $('#ueber-mich');
  zustand.ueberMich = feld.value.trim();
  await speicher.setzeEinstellung(nutzerId(), 'ueberMich', zustand.ueberMich);
  const name = $('#name');
  if (name) {
    zustand.name = name.value.replace(/\s+/g, ' ').trim();
    await speicher.setzeEinstellung(nutzerId(), 'name', zustand.name);
  }
  const status = $('#einstellungen .gespeichert');
  status.textContent = 'Gespeichert. Gilt ab dem nächsten neuen Gespräch.';
  if (!zustand.aktuell?.nachrichten.length) zeichneGespraech();
}

/* ---------- Aktionen ---------- */

function leiste(offen) {
  document.body.classList.toggle('leiste-offen', offen);
}

app.addEventListener('change', async (e) => {
  if (e.target.matches('#wahl-modell, #wahl-aufwand')) speichereWahl(e.target);
  if (e.target.id === 'plan-art') {
    $('#plan-tag-feld').hidden = e.target.value !== 'woechentlich';
    $('#plan-zeit-feld').hidden = e.target.value === 'stuendlich';
  }
  if (e.target.id === 'projekt-titel' || e.target.id === 'projekt-anweisungen') {
    const p = aktuellesProjekt();
    if (!p) return;
    if (e.target.id === 'projekt-titel') p.name = e.target.value.trim().slice(0, 80) || p.name;
    else p.anweisungen = e.target.value;
    await speichereProjekte();
    $('#titel').textContent = p.name;
  }
  if (e.target.id === 'projekt-datei') {
    const p = aktuellesProjekt();
    const fehler = $('#projekt-fehler');
    for (const datei of [...e.target.files]) {
      try {
        p?.dateien.push(await projektDateiLesen(datei));
      } catch (f) {
        if (fehler) {
          fehler.textContent = f instanceof AnhangFehler ? f.message : 'Die Datei ließ sich nicht lesen.';
          fehler.hidden = false;
        }
      }
    }
    e.target.value = '';
    await speichereProjekte();
    const meldung = fehler && !fehler.hidden ? fehler.textContent : '';
    zeichneGespraech();
    if (meldung) zeigeProjektFehler(meldung);
  }
  if (e.target.id === 'gedaechtnis-an') {
    zustand.gedaechtnisAn = e.target.checked;
    await speicher.setzeEinstellung(nutzerId(), 'gedaechtnisAn', zustand.gedaechtnisAn);
  }
});

app.addEventListener('input', (e) => {
  if (e.target.id === 'suche') {
    zustand.suche = e.target.value;
    zeichneListe();
  }
  if (e.target.id === 'suche-seite') {
    zustand.suche = e.target.value;
    const liste = $('#such-liste');
    if (liste) liste.innerHTML = suchTrefferHtml();
  }
  if (e.target.id === 'artefakt-suche') {
    zustand.artefaktSuche = e.target.value;
    const kacheln = $('#kacheln');
    if (kacheln) kacheln.innerHTML = kachelnHtml();
  }
  if (e.target.id === 'bearbeitet') passeHoeheAn(e.target);
});

app.addEventListener('keydown', (e) => {
  if (e.target.id === 'umbenennen') {
    if (e.key === 'Enter') { e.preventDefault(); umbenennenFertig(true); }
    if (e.key === 'Escape') { e.preventDefault(); umbenennenFertig(false); }
  }
  if (e.target.id === 'bearbeitet' && e.key === 'Escape') {
    zustand.bearbeite = null;
    zeichneGespraech();
  }
});

app.addEventListener('focusout', (e) => {
  if (e.target.id === 'umbenennen' && zustand.umbenennen) umbenennenFertig(true);
});

// Aufgeklappte Gedanken bleiben offen, auch wenn die Antwort weiterläuft
app.addEventListener('toggle', (e) => {
  if (e.target.matches?.('#laufend details.gedanken')) {
    const lauf = laufHier();
    if (lauf) lauf.gedankenOffen = e.target.open;
  }
}, true);

/* Frage bearbeiten oder Antwort neu erzeugen: eine neue Version ab dieser
 * Stelle, die alte bleibt (verlauf.js). */
async function neueVersion(stelle, nachrichten) {
  const g = zustand.aktuell;
  if (!g || zustand.laeufe.has(g.id)) return;
  zustand.bearbeite = null;
  if (zustand.hinweis?.id === g.id) zustand.hinweis = null;
  neueVariante(g, stelle, nachrichten);
  await merke(g);
  await antwortHolen(g);
}

app.addEventListener('click', async (e) => {
  const ziel = e.target.closest('[data-act]');
  // Ein Klick irgendwo anders schließt die Menüs im Eingabefeld
  if (!e.target.closest('.modell-halter')) zeichneModellmenue(false);
  if (!e.target.closest('.plus-halter') || akt0(e) === 'anhang') zeichnePlusmenue(false);
  if (!e.target.closest('.code-menue-halter')) $('#code-menue')?.setAttribute('hidden', '');
  if (!ziel) return;
  const akt = ziel.dataset.act;

  if (akt === 'anhang') $('#datei')?.click();
  if (akt === 'anhang-weg') {
    zustand.anhaenge.splice(Number(ziel.dataset.index), 1);
    zeichneAnhaenge();
    zeigeAnhangFehler('');
  }
  if (akt === 'modellmenue') zeichneModellmenue($('#modellmenue')?.hidden);
  if (akt === 'plusmenue') zeichnePlusmenue($('#plusmenue')?.hidden);
  if (akt === 'websuche-umschalten') await waehle('websuche', !aktuelleWahl().websuche);
  if (akt === 'code-umschalten') await waehle('code', !aktuelleWahl().code);
  if (akt === 'waehle-modell') await waehle('modell', ziel.dataset.wert);
  if (akt === 'waehle-aufwand') await waehle('aufwand', ziel.dataset.wert);
  if (akt === 'ultracode-umschalten') await waehle('ultracode', !aktuelleWahl().ultracode);
  if (akt === 'advisor-umschalten') await waehle('advisor', !aktuelleWahl().advisor);
  if (akt === 'aufwand-umschalten') {
    zustand.aufwandOffen = !zustand.aufwandOffen;
    zeichneModellmenue(true);
  }
  if (akt === 'weitere-umschalten') {
    zustand.weitereOffen = !(zustand.weitereOffen ?? Boolean(MODELLE[aktuelleWahl().modell]?.aelter));
    zeichneModellmenue(true);
  }
  if (akt === 'modellmenue-zu') {
    zeichneModellmenue(false);
    $('#knopf-modell')?.focus();
  }

  if (akt === 'vergiss') await ladeGedaechtnis({ art: 'gedaechtnis-vergessen', id: Number(ziel.dataset.id) });
  if (akt === 'alles-vergessen' && confirm('Alles vergessen, was sich Claude gemerkt hat?')) {
    await ladeGedaechtnis({ art: 'gedaechtnis-vergessen' });
  }

  if (akt === 'projekte' || akt === 'projekt-oeffnen' || akt === 'tab-artefakte' || akt === 'suche-oeffnen') {
    zustand.ansicht = { projekte: 'projekte', 'tab-artefakte': 'artefakte', 'suche-oeffnen': 'suche' }[akt] ?? { projekt: ziel.dataset.id };
    zustand.aktuell = null;
    zustand.inkognito = false;
    zeigeArtefakt(null);
    leiste(false);
    zeichneListe();
    zeichneGespraech();
  }
  // Bereich Code
  if (akt === 'tab-code') codeOeffnen('code');
  if (akt === 'aufgabe-oeffnen') codeOeffnen({ aufgabe: ziel.dataset.id });
  if (akt === 'plaene-oeffnen') {
    codeOeffnen('plaene');
    await ladePlaene();
  }
  if (akt === 'code-menue-umschalten') {
    const m = $('#code-menue');
    if (m) m.hidden = !m.hidden;
  }
  if (akt === 'code-filter' || akt === 'code-gruppe') {
    zustand[akt === 'code-filter' ? 'codeFilter' : 'codeGruppe'] = ziel.dataset.wert;
    zeichneGespraech();
  }
  if ((akt === 'aufgabe-erlauben' || akt === 'aufgabe-ablehnen') && zustand.ansicht?.aufgabe) {
    ziel.disabled = true;
    await aufgabeSchritt(zustand.ansicht.aufgabe, { art: 'aufgabe-erlauben', ereignis: ziel.dataset.ereignis, erlauben: akt === 'aufgabe-erlauben' });
  }
  if (akt === 'aufgabe-datei' && zustand.ansicht?.aufgabe) await aufgabeDatei(zustand.ansicht.aufgabe, ziel.dataset.datei);
  if (akt === 'aufgabe-archivieren' && zustand.ansicht?.aufgabe) {
    const id = zustand.ansicht.aufgabe;
    const archiviert = ziel.dataset.wert === 'ja';
    try {
      await codeAnfrage({ art: 'aufgabe-archivieren', sitzung: id, archiviert });
      const a = zustand.aufgaben?.find((x) => x.sitzung === id);
      if (a) a.archiviert = archiviert;
      codeOeffnen('code');
    } catch (fehler) {
      const st = zustand.aufgabeStand.get(id);
      if (st) st.meldung = fehler.message;
      zeichneGespraech();
    }
  }
  if (akt === 'aufgabe-nicht-senden') {
    zustand.wartend = zustand.wartend.filter((w) => w.sitzung !== ziel.dataset.id);
    await merkeWartende();
    codeOeffnen('code');
  }
  if (akt === 'plan-neu') {
    const dialog = $('#projekt-dialog');
    dialog.innerHTML = planFormHtml();
    dialog.showModal();
    $('#plan-name').focus();
  }
  if (akt === 'plan-jetzt') {
    ziel.disabled = true;
    const p = zustand.plaene?.find((x) => x.id === ziel.dataset.id);
    const d = await planSchritt({ art: 'plan-jetzt', id: ziel.dataset.id });
    if (d?.sitzung) {
      zustand.aufgaben = [{ sitzung: d.sitzung, titel: p?.name ?? '', modell: p?.modell ?? null, erstellt: new Date().toISOString(),
        status: 'laeuft', kosten: 0, archiviert: false, plan: ziel.dataset.id }, ...(zustand.aufgaben ?? [])];
      codeOeffnen({ aufgabe: d.sitzung });
    }
  }
  if (akt === 'plan-pausieren') {
    ziel.disabled = true;
    await planSchritt({ art: 'plan-pausieren', id: ziel.dataset.id, pause: ziel.dataset.wert === 'ja' });
    zeichneCode();
  }
  if (akt === 'plan-loeschen' && confirm('Diese geplante Aufgabe löschen? Was sie schon erledigt hat, bleibt unter „Code“.')) {
    if (await planSchritt({ art: 'plan-loeschen', id: ziel.dataset.id })) {
      zustand.plaene = (zustand.plaene ?? []).filter((p) => p.id !== ziel.dataset.id);
    }
    zeichneCode();
  }

  if (akt === 'tab-chats') {
    zustand.ansicht = null;
    zustand.aktuell = null;
    zeigeArtefakt(null);
    leiste(false);
    zeichneListe();
    zeichneGespraech();
  }
  if (akt === 'inkognito-umschalten') {
    zustand.inkognito = !zustand.inkognito;
    zeichneGespraech();
  }
  if (akt === 'schnee-umschalten') {
    zustand.schnee = !zustand.schnee;
    await speicher.setzeEinstellung(nutzerId(), 'schnee', zustand.schnee);
    zeichneRahmen();
  }
  if (akt === 'projekte-sortieren') {
    zustand.projektSortierung = zustand.projektSortierung === 'name' ? 'zuletzt' : 'name';
    await speicher.setzeEinstellung(nutzerId(), 'projektSortierung', zustand.projektSortierung);
    zeichneGespraech();
  }
  if (akt === 'projekt-erstellen') {
    const dialog = $('#projekt-dialog');
    dialog.innerHTML = `
      <form class="einst" id="projekt-neu">
        <div class="einst-kopf"><h2>Neues Projekt</h2>
          <button type="button" class="knopf-symbol" data-act="projekt-dialog-zu" aria-label="Schließen">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button></div>
        <input id="projekt-name" maxlength="80" placeholder="Wie heißt das Projekt?" aria-label="Name des Projekts" autocomplete="off">
        <div class="reihe"><button type="submit" class="knopf-haupt">Erstellen</button></div>
      </form>`;
    dialog.showModal();
    $('#projekt-name').focus();
  }
  if (akt === 'projekt-dialog-zu') $('#projekt-dialog')?.close();
  if (akt === 'artefakt-aus-liste') {
    const g = zustand.gespraeche.find((x) => x.id === ziel.dataset.id);
    if (!g) return;
    zustand.aktuell = g;
    zustand.ansicht = null;
    zustand.bearbeite = null;
    zeichneListe();
    zeichneGespraech({ ansEnde: true });
    zeigeArtefakt({ index: Number(ziel.dataset.index), nr: Number(ziel.dataset.nr) });
  }
  if (akt === 'diktat') diktieren();
  if (akt === 'sprach-kugel') sprachKugel();
  if (akt === 'sprache-zu') beendeSprachmodus();
  if (akt === 'projekt-datei') $('#projekt-datei')?.click();
  if (akt === 'projekt-datei-weg') {
    const p = aktuellesProjekt();
    if (p) {
      p.dateien.splice(Number(ziel.dataset.index), 1);
      await speichereProjekte();
      zeichneGespraech();
    }
  }
  if (akt === 'projekt-loeschen') {
    const p = aktuellesProjekt();
    if (p && confirm(`Projekt „${p.name}“ löschen? Die Gespräche darin bleiben.`)) {
      zustand.projekte = zustand.projekte.filter((x) => x.id !== p.id);
      for (const g of zustand.gespraeche.filter((x) => x.projekt === p.id)) {
        delete g.projekt;
        await speicher.speichereGespraech(g);
      }
      await speichereProjekte();
      zustand.ansicht = 'projekte';
      zeichneGespraech();
    }
  }
  if (akt === 'artefakt-zeigen') zeigeArtefakt({ index: Number(ziel.dataset.index), nr: Number(ziel.dataset.nr) });
  if (akt === 'artefakt-zu') zeigeArtefakt(null);
  if (akt === 'artefakt-version') zeigeArtefakt({ index: Number(ziel.dataset.index), nr: Number(ziel.dataset.nr) });
  if (akt === 'artefakt-kopieren' || akt === 'artefakt-laden') {
    const a = offenesArtefakt();
    if (!a) return;
    if (akt === 'artefakt-kopieren') {
      try {
        await navigator.clipboard.writeText(a.inhalt);
        ziel.textContent = 'Kopiert';
        setTimeout(() => { ziel.textContent = 'Kopieren'; }, 1500);
      } catch {
        ziel.textContent = 'Ging nicht';
      }
    } else {
      const { name, blob } = dateiVon(a);
      const link = document.createElement('a');
      link.href = URL.createObjectURL(blob);
      link.download = name;
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 1000);
    }
  }

  if (akt === 'umbenennen') {
    zustand.umbenennen = ziel.dataset.id;
    zeichneListe();
  }
  if (akt === 'titel-umbenennen' && zustand.aktuell?.nachrichten.length) {
    zustand.umbenennen = zustand.aktuell.id;
    if (!gibtEs(zustand.aktuell)) zustand.umbenennen = null;
    leiste(true);
    zeichneListe();
  }
  if (akt === 'bearbeite') {
    zustand.bearbeite = Number(ziel.dataset.index);
    zeichneGespraech();
    const feld = $('#bearbeitet');
    if (feld) {
      passeHoeheAn(feld);
      feld.focus();
      feld.setSelectionRange(feld.value.length, feld.value.length);
    }
  }
  if (akt === 'bearbeiten-abbrechen') {
    zustand.bearbeite = null;
    zeichneGespraech();
  }
  if (akt === 'bearbeiten-senden') {
    const stelle = Number(ziel.dataset.index);
    const alt = zustand.aktuell?.nachrichten[stelle];
    const text = $('#bearbeitet')?.value ?? '';
    const anhaenge = anhaengeAus(alt?.content);
    if (!alt || (!text.trim() && !anhaenge.length)) return;
    await neueVersion(stelle, [{ role: 'user', content: inhaltMit(text, anhaenge) }]);
  }
  if (akt === 'neu-erzeugen') {
    await neueVersion(Number(ziel.dataset.index), []);
  }
  if (akt === 'version') {
    const g = zustand.aktuell;
    if (!g || zustand.laeufe.has(g.id)) return;
    if (wechsleVariante(g, Number(ziel.dataset.index), Number(ziel.dataset.nr))) {
      if (zustand.hinweis?.id === g.id) zustand.hinweis = null;
      if (!g.inkognito) await speicher.speichereGespraech(g);
      zeichneGespraech();
    }
  }

  if (akt === 'leiste') leiste(true);
  if (akt === 'leiste-zu') leiste(false);

  if (akt === 'neu') {
    zustand.ansicht = null;
    zustand.aktuell = null;
    zustand.inkognito = false;
    zustand.bearbeite = null;
    zeigeArtefakt(null);
    leiste(false);
    zeichneListe();
    zeichneGespraech({ ansEnde: true });
    $('#frage')?.focus();
  }

  if (akt === 'oeffne') {
    zustand.aktuell = zustand.gespraeche.find((g) => g.id === ziel.dataset.id) || null;
    zustand.ansicht = null;
    zustand.inkognito = false;
    zustand.bearbeite = null;
    zeigeArtefakt(null);
    leiste(false);
    zeichneListe();
    zeichneGespraech({ ansEnde: true });
  }

  if (akt === 'loesche') {
    const g = zustand.gespraeche.find((x) => x.id === ziel.dataset.id);
    if (!g || !confirm(`„${g.titel || 'Ohne Titel'}“ löschen?`)) return;
    // Erst aus der Liste, dann anhalten: So speichert die laufende Antwort
    // das Gespräch nicht wieder (siehe gibtEs).
    zustand.gespraeche = zustand.gespraeche.filter((x) => x.id !== g.id);
    zustand.laeufe.get(g.id)?.ctrl.abort();
    await speicher.loescheGespraech(g.id);
    if (zustand.aktuell?.id === g.id) zustand.aktuell = null;
    zeichneListe();
    zeichneGespraech();
  }

  if (akt === 'kopieren') {
    const alle = zustand.aktuell?.nachrichten || [];
    const index = Number(ziel.dataset.index);
    const n = alle[index];
    if (!n) return;
    // Eine Antwort mit Werkzeugen besteht aus mehreren Nachrichten: allen Text kopieren
    const von = n.role === 'assistant' ? frageVor(alle, index) + 1 : index;
    const text = alle.slice(von, index + 1).filter((m) => m.role === n.role).map((m) => textAus(m.content)).join('\n\n');
    try {
      await navigator.clipboard.writeText(text);
      ziel.innerHTML = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12l5 5L20 7"/></svg>';
      ziel.setAttribute('aria-label', 'Kopiert');
      setTimeout(() => {
        ziel.innerHTML = SYMBOLE.kopieren;
        ziel.setAttribute('aria-label', 'Kopieren');
      }, 1500);
    } catch {
      ziel.setAttribute('aria-label', 'Kopieren ging nicht');
    }
  }

  if (akt === 'nochmal') {
    const g = zustand.aktuell;
    if (!g || zustand.laeufe.has(g.id)) return;
    zustand.hinweis = null;
    if (g.nachrichten[g.nachrichten.length - 1]?.role === 'user') await antwortHolen(g);
    else zeichneGespraech();
  }

  if (akt === 'einstellungen') {
    leiste(false);
    oeffneEinstellungen();
  }

  if (akt === 'neuigkeit-einstellen') {
    e.preventDefault();
    $('#neuigkeit')?.close();
    oeffneEinstellungen();
    $('#wahl-modell')?.scrollIntoView({ block: 'center' });
  }

  if (akt === 'ueber-mich-speichern') await speichereUeberMich();

  if (akt === 'einfuehrung') {
    $('#einstellungen')?.close();
    await fuehreEin();
  }

  if (akt === 'abmelden') {
    $('#einstellungen')?.close();
    await abgemeldet('');
  }
});

document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    leiste(false);
    zeichneModellmenue(false);
    zeichnePlusmenue(false);
  }
});

/* ---------- Neu laden für eine neue Fassung ---------- */

/* Nichts darf dabei verloren gehen: keine entstehende Antwort, nichts
 * Getipptes oder Angehängtes, kein Inkognito-Chat (der ist nirgends
 * gespeichert), kein offenes Fenster oder Artefakt, kein Diktat. Nicht,
 * während ein Gespräch gespeichert wird, und nicht, während eine Aufgabe
 * hinausgeht, die auf Netz gewartet hat – nach dem Neuladen ginge sie noch
 * einmal los. Und nur aus einem Gespräch oder von der Startseite – dorthin
 * findet die App zurück. */
function darfNeuLaden() {
  if (!sitzung()) {
    // Anmeldeseite und Einführung: nicht, während jemand tippt oder liest
    return !document.querySelector('.einf') && ![...document.querySelectorAll('#anmeldeform input')].some((f) => f.value);
  }
  return !zustand.laeufe.size && !schreibt && !sendetWartende
    && !zustand.ansicht
    && !$('#frage')?.value && !zustand.anhaenge.length
    && zustand.bearbeite === null && zustand.umbenennen === null
    && !zustand.aktuell?.inkognito && !zustand.inkognito
    && !zustand.artefakt && !zustand.hinweis
    && !document.querySelector('dialog[open], .einf')
    && !diktat && !globalThis.speechSynthesis?.speaking;
}

const PLATZ = 'fragmal.platz';

/* Welches Gespräch offen ist und wie weit gelesen – nur für das eine
 * Neuladen (sessionStorage, gilt eine Minute). */
function platzMerken() {
  try {
    const g = zustand.aktuell;
    const verlauf = $('#verlauf');
    if (!g?.nachrichten.length || !verlauf) {
      sessionStorage.removeItem(PLATZ);
      return;
    }
    sessionStorage.setItem(PLATZ, JSON.stringify({
      nutzer: nutzerId(), gespraech: g.id, oben: verlauf.scrollTop, unten: amEnde(verlauf), zeit: Date.now(),
    }));
  } catch {
    // Speicher gesperrt: dann eben die Startseite
  }
}

function platzHolen(id, gespraeche) {
  try {
    const p = JSON.parse(sessionStorage.getItem(PLATZ) || 'null');
    sessionStorage.removeItem(PLATZ);
    if (!p || p.nutzer !== id || !(Date.now() - p.zeit < 60_000)) return null;
    const g = gespraeche.find((x) => x.id === p.gespraech);
    return g ? { g, oben: Number(p.oben) || 0, unten: p.unten !== false } : null;
  } catch {
    return null;
  }
}

/* ---------- Start ---------- */

/* Neue Fassung von selbst (Fassung 24, 29.12.2026). Tobi: „Ja mach dass Frag
 * mal sich selbst aktualisiert“. Das Handy hält die App im Speicher; holt Amy
 * sie nur nach vorn, lädt nichts neu, und der Browser sieht nicht nach einer
 * neuen Fassung – Fassung 23 kam bei ihr erst an, als sie die App ganz
 * geschlossen hatte. Jetzt wie in Mahlzeit und „Meine Apps“: beim
 * Zurückkommen und wenn das Netz wiederkommt selbst nachsehen, höchstens alle
 * zehn Minuten. Übernimmt ein neuer Worker (skipWaiting, clients.claim), lädt
 * die Seite einmal neu – aber nur, wenn dabei nichts verloren geht
 * (darfNeuLaden), sonst beim nächsten Wechsel in den Hintergrund oder zurück.
 * Danach ist dasselbe Gespräch wieder auf (platzMerken, platzHolen).
 *
 * Seit Fassung 25 kommt auch beim Öffnen erst die Fassung aus dem Vorrat; die
 * Seite sieht dabei gleich nach einer neuen (oben in index.html). Bis hierher
 * lädt sie von selbst neu, ab SEITE.laeuft entscheidet darfNeuLaden. */
let neueFassung = false; // ein neuer Worker hat übernommen, das Neuladen steht noch aus

function neuLadenWennFrei() {
  if (!neueFassung || !darfNeuLaden()) return;
  neueFassung = false;
  platzMerken();
  location.reload();
}

if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  navigator.serviceWorker.addEventListener('controllerchange', async () => {
    // Beim allerersten Öffnen übernimmt der Worker auch – mit derselben Fassung, die schon läuft
    const namen = await caches.keys().catch(() => []);
    if (!namen.some((n) => Number(/^fragmal-v(\d+)$/.exec(n)?.[1]) > Number(FASSUNG))) return;
    neueFassung = true;
    neuLadenWennFrei();
  });
  if (window.SEITE) window.SEITE.laeuft = true;
  navigator.serviceWorker.register('sw.js').catch(() => {});
  let nachgesehen = -Infinity;
  const nachNeuemSehen = () => {
    if (performance.now() - nachgesehen < 10 * 60_000) return;
    nachgesehen = performance.now();
    Promise.resolve().then(() => navigator.serviceWorker.getRegistration()).then((r) => r && r.update()).catch(() => {});
  };
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden) nachNeuemSehen();
    neuLadenWennFrei();
  });
  addEventListener('online', nachNeuemSehen);
}

if (sitzung()) {
  zeigeApp().catch((fehler) => {
    console.error(fehler);
    app.innerHTML = `<main class="anmeldung"><div class="anmeldung-in"><h1>Frag mal</h1>
      <p>Der Speicher auf diesem Gerät ist nicht erreichbar. In einem privaten Fenster geht das nicht.</p>
      <p><a href="">Neu laden</a></p></div></main>`;
  });
} else {
  zeigeStart();
}
