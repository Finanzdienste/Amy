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
import { Abbruch, frage, textAus, verbrauchHolen } from './api.js';
import { markdownZuHtml, maskiere } from './markdown.js';
import { alsDollar, kostenUSD } from './kosten.js';
import { AnhangFehler, GRENZEN, anhaengeAus, anhangLesen, datenUrl, inhaltMit } from './anhaenge.js';
import * as speicher from './store.js';
import {
  istInstalliert, istIOS, seitenNachAnmeldung, seitenVorAnmeldung, zeigeEinfuehrung,
} from './einfuehrung.js';

export const FASSUNG = '10';

/* Zum Antippen im leeren Gespräch: Füllt das Eingabefeld, abgeschickt wird
 * erst, wenn man selbst auf ↑ tippt. */
const BEISPIELE = [
  ['🍝', 'Was kann ich heute mit Nudeln, Spinat und Feta kochen?'],
  ['✉️', 'Hilf mir, eine freundliche Absage für eine Einladung zu schreiben.'],
  ['🔍', 'Erklär mir einfach, wie eine Wärmepumpe funktioniert.'],
  ['🗺️', 'Plane mit mir ein entspanntes Wochenende am Meer.'],
];

const BEGRUESST = 'fragmal.begruesst';

/* Wählbar in den Einstellungen. Die Funktion amy-chat prüft dieselbe Liste. */
const MODELLE = {
  'claude-opus-5-5': {
    kurz: 'Opus 5.5',
    zeile: 'Für fast alles – fragt bei Schwierigem Fable um Rat',
    name: 'Opus 5.5 mit Advisor (empfohlen)',
    text: 'Opus antwortet. Mit dem Advisor (so heißt das bei Anthropic) kann Opus bei schwierigen Fragen zwischendurch Fable 5.2, das stärkste Modell, um Rat fragen – nur dann wird es teurer. Schnell und günstig.',
  },
  'claude-opus-5-5-allein': {
    kurz: 'Opus 5.5 ohne Advisor',
    zeile: 'Nur Opus, etwas schneller und günstiger',
    name: 'Opus 5.5 ohne Advisor',
    text: 'Nur Opus, ohne Rückfrage bei Fable. Etwas schneller und günstiger, bei kniffligen Fragen etwas schwächer.',
  },
  'claude-sonnet-5-5': {
    kurz: 'Sonnet 5.5',
    zeile: 'Halb so teuer wie Opus und flott',
    name: 'Sonnet 5.5 mit Advisor (sparsam)',
    text: 'Halb so teuer wie Opus und flott. Mit dem Advisor fragt Sonnet bei schwierigen Fragen Fable 5.2 um Rat.',
  },
  'claude-haiku-5-5': {
    kurz: 'Haiku 5.5',
    zeile: 'Blitzschnell, kostet fast nichts',
    name: 'Haiku 5.5 (blitzschnell)',
    text: 'Das kleinste Modell: sehr schnell und kostet fast nichts. Gut für schnelle Fragen, nicht für Knifflige.',
  },
  'claude-fable-5-2': {
    kurz: 'Fable 5.2',
    zeile: 'Das stärkste – langsamer und doppelt so teuer',
    name: 'Fable 5.2 (das stärkste)',
    text: 'Fable antwortet selbst. Etwa doppelt so teuer und spürbar langsamer – lohnt sich für wirklich knifflige Sachen.',
  },
};
const AUFWAENDE = {
  low: { name: 'Niedrig', text: 'Schnelle, kurze Antworten mit wenig Nachdenken.' },
  medium: { name: 'Mittel (empfohlen)', text: 'Für die meisten Gespräche genau richtig.' },
  high: { name: 'Hoch', text: 'Denkt gründlicher nach, dauert etwas länger.' },
  xhigh: { name: 'Sehr hoch', text: 'Für schwierige Aufgaben. Kann eine Weile dauern.' },
  max: { name: 'Maximal', text: 'So gründlich wie möglich. Kann mehrere Minuten dauern und bei sehr langen Antworten abbrechen.' },
};
const VORGABE = { modell: 'claude-opus-5-5', aufwand: 'medium' };

/* Was neu ist: einmal je Konto und Gerät als kleines Fenster nach dem Öffnen.
 * Für die nächste Neuigkeit Kennung und Text ändern. Wer die Einführung
 * gerade erst sieht, bekommt das Fenster nicht. */
const NEUIGKEIT = {
  kennung: 'modelle-1',
  titel: 'Neu: Modell und Aufwand selbst wählen',
  html: `
    <p>Unter „Über mich &amp; Einstellungen“ kannst du jetzt aussuchen, wer dir antwortet
      und wie gründlich nachgedacht wird.</p>
    <ul class="einf-liste">
      <li><strong>Opus 5.5 mit Advisor</strong> wie bisher, für fast alles richtig. Der
        Advisor heißt: Opus darf bei Schwierigem Fable 5.2 um Rat fragen.</li>
      <li><strong>Opus 5.5 ohne Advisor</strong>, nur Opus</li>
      <li><strong>Fable 5.2</strong>, das stärkste, für richtig Knifflige</li>
      <li><strong>Sonnet 5.5</strong> und <strong>Haiku 5.5</strong>, schneller und günstiger</li>
      <li><strong>Aufwand</strong> von „Niedrig“ (schnell) bis „Maximal“ (sehr gründlich)</li>
    </ul>
    <p class="klein">Die Wahl gilt ab dem nächsten neuen Gespräch.</p>`,
};

const app = document.getElementById('app');
const grob = matchMedia('(pointer: coarse)').matches;

const zustand = {
  gespraeche: [],
  aktuell: null, // offenes Gespräch; null heißt: neues, noch leeres
  laeufe: new Map(), // Gespräch-ID → { ctrl, text, denkt }, solange eine Antwort entsteht
  hinweis: null, // { id, text, nochmal }
  ueberMich: '',
  anhaenge: [], // Fotos und PDFs für die nächste Nachricht (anhaenge.js)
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

function kurzesDatum(ms) {
  const d = new Date(ms);
  const jetzt = new Date();
  const tage = Math.round((new Date(jetzt.toDateString()) - new Date(d.toDateString())) / 86_400_000);
  if (tage === 0) return d.toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
  if (tage === 1) return 'gestern';
  if (tage < 7) return d.toLocaleDateString('de-DE', { weekday: 'long' });
  return d.toLocaleDateString('de-DE', { day: 'numeric', month: 'short' });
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
  for (const lauf of zustand.laeufe.values()) lauf.ctrl.abort();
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
            <span aria-hidden="true">＋</span> Neues Gespräch
          </button>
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
          <button type="button" class="knopf-symbol nur-schmal" data-act="leiste" aria-label="Gespräche zeigen">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M4 12h16M4 17h16"/></svg>
          </button>
          <h1 class="titel" id="titel">Neues Gespräch</h1>
          <button type="button" class="knopf-symbol" data-act="neu" aria-label="Neues Gespräch">
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>
          </button>
        </header>
        <div class="verlauf" id="verlauf" aria-live="polite"></div>
        <form class="eingabe" id="eingabe">
          <div class="eingabe-in">
            <div class="anhang-reihe" id="anhang-reihe" hidden></div>
            <textarea id="frage" rows="1" placeholder="Schreib etwas …" aria-label="Nachricht"
              enterkeyhint="${grob ? 'enter' : 'send'}"></textarea>
            <div class="eingabe-leiste">
              <button type="button" class="knopf-rund" data-act="anhang" aria-label="Foto oder PDF anhängen">
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 5v14M5 12h14"/></svg>
              </button>
              <input type="file" id="datei" accept="image/*,application/pdf" multiple hidden>
              <span class="lueckenfueller"></span>
              <div class="wahl-halter">
                <button type="button" class="knopf-modell" id="knopf-modell" data-act="modellmenue"
                  aria-haspopup="true" aria-expanded="false"></button>
                <div class="menue" id="modellmenue" role="menu" hidden></div>
              </div>
              <button type="submit" class="knopf-senden" id="senden" aria-label="Senden">
                <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19V5M6 11l6-6 6 6"/></svg>
              </button>
            </div>
          </div>
          <p class="anhang-fehler" id="anhang-fehler" role="alert" hidden></p>
        </form>
      </main>
    </div>
    <dialog id="einstellungen" class="dialog"></dialog>
    <dialog id="neuigkeit" class="dialog"></dialog>`;

  const id = nutzerId();
  const [gespraeche, ueberMich, eingefuehrt, modell, aufwand, neuigkeit] = await Promise.all([
    speicher.gespraecheVon(id),
    speicher.holeEinstellung(id, 'ueberMich'),
    speicher.holeEinstellung(id, 'eingefuehrt'),
    speicher.holeEinstellung(id, 'modell'),
    speicher.holeEinstellung(id, 'aufwand'),
    speicher.holeEinstellung(id, 'neuigkeit'),
  ]);
  zustand.gespraeche = gespraeche;
  zustand.ueberMich = ueberMich || '';
  zustand.modell = MODELLE[modell] ? modell : VORGABE.modell;
  zustand.aufwand = AUFWAENDE[aufwand] ? aufwand : VORGABE.aufwand;
  zustand.aktuell = null;
  speicher.dauerhaftBitten();

  const feld = $('#frage');
  feld.addEventListener('input', () => passeHoeheAn(feld));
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
    const text = feld.value;
    if (!text.trim() && !zustand.anhaenge.length) return;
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
  ladeGuthaben({ sofort: true });
  if (!eingefuehrt) fuehreEin();
  else if (neuigkeit !== NEUIGKEIT.kennung) zeigeNeuigkeit();
  else if (!grob) feld.focus();
}

/* Das Fenster mit der Neuigkeit; danach nicht wieder. */
async function zeigeNeuigkeit() {
  const dialog = $('#neuigkeit');
  if (!dialog) return;
  dialog.innerHTML = `
    <form method="dialog" class="einst neuigkeit">
      <h2>✨ ${NEUIGKEIT.titel}</h2>
      ${NEUIGKEIT.html}
      <div class="reihe">
        <button type="submit" class="knopf-haupt" value="einstellen" data-act="neuigkeit-einstellen">Jetzt einstellen</button>
        <button type="submit" class="knopf-leise" value="spaeter">Später</button>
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

function zeichneListe() {
  const liste = $('#liste');
  if (!liste) return;
  if (!zustand.gespraeche.length) {
    liste.innerHTML = '<p class="liste-leer">Noch keine Gespräche.</p>';
    return;
  }
  liste.innerHTML = zustand.gespraeche.map((g) => `
    <div class="eintrag${g.id === zustand.aktuell?.id ? ' aktiv' : ''}">
      <button type="button" class="eintrag-knopf" data-act="oeffne" data-id="${g.id}">
        <span class="eintrag-titel">${maskiere(g.titel || 'Ohne Titel')}</span>
        <span class="eintrag-zeit">${kurzesDatum(g.geaendert)}</span>
      </button>
      <button type="button" class="eintrag-weg" data-act="loesche" data-id="${g.id}" aria-label="Gespräch löschen">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg>
      </button>
    </div>`).join('');
}

/* ---------- Gespräch ---------- */

function leererZustand() {
  const tipp = istIOS() && !istInstalliert()
    ? `<p class="tipp">Tipp: Über <strong>Teilen → Zum Home-Bildschirm</strong> wird daraus eine App.
       Dann löscht Safari die Gespräche auch nicht, wenn du sie eine Weile nicht nutzt.</p>`
    : '';
  const ueber = zustand.ueberMich.trim()
    ? ''
    : `<p class="tipp">Unter <button type="button" class="link" data-act="einstellungen">Über mich</button>
       kannst du Claude ein paar Dinge über dich mitgeben, die es in jedem neuen Gespräch weiß.</p>`;
  const beispiele = BEISPIELE.map(([bild, text]) =>
    `<button type="button" class="beispiel" data-act="beispiel" data-text="${maskiere(text)}">
      <span aria-hidden="true">${bild}</span> ${maskiere(text)}</button>`).join('');
  return `
    <div class="leer">
      <h2>Worüber möchtest du reden?</h2>
      <p>Frag, was du wissen willst, lass dir etwas erklären, schreiben oder durchdenken.</p>
      <div class="beispiele">${beispiele}</div>
      ${ueber}${tipp}
    </div>`;
}

function anhangHtml(a, { weg = null } = {}) {
  const x = weg === null ? '' : `<button type="button" class="anhang-weg" data-act="anhang-weg" data-index="${weg}"
    aria-label="${maskiere(a.name)} entfernen"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button>`;
  if (a.art === 'bild') {
    return `<div class="anhang bild"><img src="${datenUrl(a)}" alt="${maskiere(a.name)}">${x}</div>`;
  }
  return `<div class="anhang pdf"><span class="pdf-zeichen" aria-hidden="true">PDF</span>
    <span class="anhang-name">${maskiere(a.name)}</span>${x}</div>`;
}

function nachrichtHtml(n, index) {
  if (n.role === 'user') {
    const text = typeof n.content === 'string' ? n.content : textAus(n.content);
    const anhaenge = anhaengeAus(n.content);
    return `<div class="nachricht von-mir">
      ${anhaenge.length ? `<div class="anhaenge">${anhaenge.map((a) => anhangHtml(a)).join('')}</div>` : ''}
      ${text.trim() ? `<div class="blase">${maskiere(text)}</div>` : ''}</div>`;
  }
  const text = textAus(n.content);
  return `
    <div class="nachricht von-claude">
      <div class="md">${markdownZuHtml(text)}</div>
      <div class="werkzeuge">
        <button type="button" class="knopf-klein" data-act="kopieren" data-index="${index}">Kopieren</button>
      </div>
    </div>`;
}

function laufHier() {
  return zustand.aktuell ? zustand.laeufe.get(zustand.aktuell.id) : undefined;
}

function laufendHtml(l) {
  const zustandText = l.berater ? 'fragt Fable um Rat' : l.denkt ? 'denkt nach' : 'liest';
  const status = `<div class="denkt" role="status"><span></span><span></span><span></span>
      <em>${zustandText}</em></div>`;
  if (!l.text) {
    return `<div class="nachricht von-claude laufend" id="laufend">${status}</div>`;
  }
  // Fragt Opus mitten in der Antwort um Rat, steht der Hinweis unter dem Text.
  return `<div class="nachricht von-claude laufend" id="laufend"><div class="md">${markdownZuHtml(l.text)}</div>${l.berater ? status : ''}</div>`;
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

function zeichneGespraech({ ansEnde = false } = {}) {
  const verlauf = $('#verlauf');
  if (!verlauf) return;
  const g = zustand.aktuell;
  const bleibUnten = ansEnde || amEnde(verlauf);
  $('#titel').textContent = g?.titel || 'Neues Gespräch';
  document.title = g?.titel ? `${g.titel} · Frag mal` : 'Frag mal';

  if (!g || !g.nachrichten.length) {
    // Ein leeres Gespräch beginnt oben, mit der Überschrift
    verlauf.innerHTML = leererZustand();
    verlauf.scrollTop = 0;
    zeichneSendeknopf();
    zeichneModellknopf();
    return;
  }
  let html = g.nachrichten.map(nachrichtHtml).join('');
  if (zustand.laeufe.has(g.id)) html += laufendHtml(zustand.laeufe.get(g.id));
  if (zustand.hinweis?.id === g.id) html += hinweisHtml();
  else if (ohneAntwort(g)) html += hinweisHtml({ text: 'Darauf ist keine Antwort angekommen.', nochmal: true });
  verlauf.innerHTML = `<div class="verlauf-in">${html}</div>`;
  zeichneSendeknopf();
  zeichneModellknopf();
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
    try {
      zustand.anhaenge.push(await anhangLesen(datei));
    } catch (fehler) {
      zeigeAnhangFehler(fehler instanceof AnhangFehler ? fehler.message : 'Die Datei ließ sich nicht lesen.');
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
    modell: MODELLE[k?.modell] ? k.modell : zustand.modell,
    aufwand: AUFWAENDE[k?.aufwand] ? k.aufwand : zustand.aufwand,
  };
}

function zeichneModellknopf() {
  const knopf = $('#knopf-modell');
  if (!knopf) return;
  const { modell, aufwand } = aktuelleWahl();
  knopf.innerHTML = `${maskiere(MODELLE[modell].kurz)}${aufwand === 'medium' ? '' : ` · ${maskiere(AUFWAENDE[aufwand].name)}`}
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg>`;
}

function zeichneModellmenue(offen) {
  const menue = $('#modellmenue');
  const knopf = $('#knopf-modell');
  if (!menue || !knopf) return;
  menue.hidden = !offen;
  knopf.setAttribute('aria-expanded', String(offen));
  if (!offen) return;
  const { modell, aufwand } = aktuelleWahl();
  menue.innerHTML = `
    <p class="menue-titel">Modell</p>
    ${Object.entries(MODELLE).map(([k, m]) => `
      <button type="button" role="menuitemradio" aria-checked="${k === modell}" class="menue-punkt${k === modell ? ' an' : ''}"
        data-act="waehle-modell" data-wert="${k}">
        <span class="menue-name">${maskiere(m.kurz)}</span>
        <span class="menue-text">${maskiere(m.zeile)}</span>
      </button>`).join('')}
    <p class="menue-titel">Aufwand</p>
    <div class="menue-aufwand">${Object.entries(AUFWAENDE).map(([k, a]) => `
      <button type="button" role="menuitemradio" aria-checked="${k === aufwand}" class="chip${k === aufwand ? ' an' : ''}"
        data-act="waehle-aufwand" data-wert="${k}" title="${maskiere(a.text)}">${maskiere(a.name.replace(/ \(.*\)$/, ''))}</button>`).join('')}
    </div>`;
}

async function waehle(art, wert) {
  const id = nutzerId();
  if (art === 'modell' && MODELLE[wert]) zustand.modell = wert;
  if (art === 'aufwand' && AUFWAENDE[wert]) zustand.aufwand = wert;
  await speicher.setzeEinstellung(id, art, art === 'modell' ? zustand.modell : zustand.aufwand);
  const g = zustand.aktuell;
  if (g?.nachrichten.length) {
    // Gilt im offenen Gespräch ab der nächsten Frage
    g.kontext = { ...g.kontext, [art]: art === 'modell' ? zustand.modell : zustand.aufwand };
    await merke(g);
  }
  zeichneModellknopf();
  zeichneModellmenue(true);
}

function zeichneSendeknopf() {
  const knopf = $('#senden');
  if (!knopf) return;
  const laeuftHier = laufHier();
  knopf.classList.toggle('stopp', Boolean(laeuftHier));
  knopf.setAttribute('aria-label', laeuftHier ? 'Antwort anhalten' : 'Senden');
  knopf.innerHTML = laeuftHier
    ? '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="7" y="7" width="10" height="10" rx="1.5"/></svg>'
    : '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19V5M6 11l6-6 6 6"/></svg>';
}

function neuesGespraech() {
  return {
    id: neueId(),
    nutzer: nutzerId(),
    titel: '',
    erstellt: Date.now(),
    geaendert: Date.now(),
    // Wird hier festgehalten und danach nie mehr geändert (siehe store.js).
    kontext: { ueberMich: zustand.ueberMich, datum: heute(), modell: zustand.modell, aufwand: zustand.aufwand },
    nachrichten: [],
    verbrauch: [],
  };
}

async function merke(g) {
  g.geaendert = Date.now();
  await speicher.speichereGespraech(g);
  const rest = zustand.gespraeche.filter((x) => x.id !== g.id);
  zustand.gespraeche = [g, ...rest];
  zeichneListe();
}

async function senden(text, anhaenge = []) {
  let g = zustand.aktuell;
  if (!g) {
    g = neuesGespraech();
    zustand.aktuell = g;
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
  return g.nutzer === nutzerId() && zustand.gespraeche.some((x) => x.id === g.id);
}

async function antwortHolen(g) {
  const lauf = { ctrl: new AbortController(), text: '', denkt: false, versteckt: document.hidden };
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

  if (token) {
    try {
      const fertig = await frage({
        token,
        kontext: g.kontext,
        nachrichten: g.nachrichten,
        signal: lauf.ctrl.signal,
        beiEreignis: (e) => {
          if (e.t === 'denkt') lauf.denkt = true;
          if (e.t === 'berater') lauf.berater = true;
          if (e.t === 'text') {
            lauf.text += e.d;
            lauf.berater = false;
          }
          zeichneLaufendBald();
        },
      });
      if (Array.isArray(fertig.inhalt) && fertig.inhalt.length) {
        g.nachrichten.push({ role: 'assistant', content: fertig.inhalt });
      }
      g.verbrauch.push({ zeit: Date.now(), usd: kostenUSD(fertig.nutzung, fertig.modell) });
      ladeGuthaben();
      if (fertig.stop === 'max_tokens') {
        zustand.hinweis = { id: g.id, text: 'Die Antwort war zu lang und wurde abgeschnitten. Schreib „weiter“, dann setzt Claude fort.' };
      } else if (fertig.stop === 'refusal') {
        zustand.hinweis = { id: g.id, text: 'Diese Anfrage wurde aus Sicherheitsgründen nicht beantwortet.' };
      }
    } catch (fehler) {
      // Was bis dahin angekommen ist, bleibt als Antwort stehen.
      const teil = lauf.text.trim();
      if (teil) g.nachrichten.push({ role: 'assistant', content: [{ type: 'text', text: lauf.text }] });
      if (fehler.status === 401) {
        if (gibtEs(g)) await merke(g);
        await abgemeldet('Die Anmeldung ist abgelaufen. Bitte neu anmelden.');
        return;
      }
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
  if (zustand.aktuell?.id === g.id) zeichneGespraech();
  if (!document.hidden) nachholen();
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
  if (document.hidden) {
    for (const lauf of zustand.laeufe.values()) lauf.versteckt = true;
  } else {
    nachholen();
  }
});

/* ---------- Einstellungen ---------- */

/* ---------- API-Guthaben ---------- */

/* Holt den Stand höchstens alle zwei Minuten (die Funktion selbst fragt
 * Anthropic höchstens alle fünf). */
async function ladeGuthaben({ sofort = false } = {}) {
  if (!sofort && zustand.guthabenZeit && Date.now() - zustand.guthabenZeit < 120_000) return;
  zustand.guthabenZeit = Date.now();
  let token;
  try {
    token = await gueltigesToken();
  } catch {
    return;
  }
  if (!token) return;
  zustand.guthaben = await verbrauchHolen({ token });
  zeichneGuthaben();
}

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
          `<option value="${k}"${k === zustand.modell ? ' selected' : ''}>${m.name}</option>`).join('')}</select>
      </label>
      <p class="klein" id="wahl-modell-text">${MODELLE[zustand.modell].text}</p>
      <label class="wahl">Aufwand
        <select id="wahl-aufwand">${Object.entries(AUFWAENDE).map(([k, a]) =>
          `<option value="${k}"${k === zustand.aufwand ? ' selected' : ''}>${a.name}</option>`).join('')}</select>
      </label>
      <p class="klein" id="wahl-aufwand-text">${AUFWAENDE[zustand.aufwand].text}</p>

      <h3>API-Guthaben diesen Monat</h3>
      <div id="guthaben-einst">${guthabenHtml(zustand.guthaben, { ausfuehrlich: true })}</div>
      <p>Davon in dieser App auf diesem Gerät: <strong>${alsDollar(verbrauchDiesenMonat())}</strong>
        <span class="klein">(geschätzt)</span></p>

      <h3>Konto</h3>
      <p>Angemeldet als ${maskiere(s?.nutzer?.email || '')}</p>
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
    $('#wahl-modell-text').textContent = MODELLE[feld.value].text;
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
  const status = $('#einstellungen .gespeichert');
  status.textContent = 'Gespeichert. Gilt ab dem nächsten neuen Gespräch.';
  if (!zustand.aktuell?.nachrichten.length) zeichneGespraech();
}

/* ---------- Aktionen ---------- */

function leiste(offen) {
  document.body.classList.toggle('leiste-offen', offen);
}

app.addEventListener('change', (e) => {
  if (e.target.matches('#wahl-modell, #wahl-aufwand')) speichereWahl(e.target);
});

app.addEventListener('click', async (e) => {
  const ziel = e.target.closest('[data-act]');
  // Ein Klick irgendwo anders schließt die Modellwahl
  if (!e.target.closest('.wahl-halter')) zeichneModellmenue(false);
  if (!ziel) return;
  const akt = ziel.dataset.act;

  if (akt === 'anhang') $('#datei')?.click();
  if (akt === 'anhang-weg') {
    zustand.anhaenge.splice(Number(ziel.dataset.index), 1);
    zeichneAnhaenge();
    zeigeAnhangFehler('');
  }
  if (akt === 'modellmenue') zeichneModellmenue($('#modellmenue')?.hidden);
  if (akt === 'waehle-modell') await waehle('modell', ziel.dataset.wert);
  if (akt === 'waehle-aufwand') await waehle('aufwand', ziel.dataset.wert);

  if (akt === 'leiste') leiste(true);
  if (akt === 'leiste-zu') leiste(false);

  if (akt === 'neu') {
    zustand.aktuell = null;
    leiste(false);
    zeichneListe();
    zeichneGespraech({ ansEnde: true });
    $('#frage')?.focus();
  }

  if (akt === 'oeffne') {
    zustand.aktuell = zustand.gespraeche.find((g) => g.id === ziel.dataset.id) || null;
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
    const n = zustand.aktuell?.nachrichten[Number(ziel.dataset.index)];
    if (!n) return;
    try {
      await navigator.clipboard.writeText(textAus(n.content));
      ziel.textContent = 'Kopiert';
      setTimeout(() => { ziel.textContent = 'Kopieren'; }, 1500);
    } catch {
      ziel.textContent = 'Ging nicht';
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

  if (akt === 'beispiel') {
    const feld = $('#frage');
    feld.value = ziel.dataset.text;
    passeHoeheAn(feld);
    feld.focus();
    feld.setSelectionRange(feld.value.length, feld.value.length);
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
  }
});

/* ---------- Start ---------- */

if ('serviceWorker' in navigator && location.protocol === 'https:') {
  navigator.serviceWorker.register('sw.js').catch(() => {});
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
