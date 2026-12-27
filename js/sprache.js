/*
 * Sprechen statt tippen, wie bei Claude:
 *  - Diktieren (Mikrofon im Eingabefeld): Was man sagt, landet als Text im
 *    Feld. Abgeschickt wird erst mit ↑.
 *  - Sprachmodus (runder Knopf rechts, solange das Feld leer ist): Claude hört
 *    zu, schickt die Frage ab und liest die Antwort vor, dann hört es wieder zu.
 *
 * Beides benutzt, was der Browser kann (Web Speech API): Erkennung
 * (SpeechRecognition) und Vorlesen (speechSynthesis). Fehlt die Erkennung,
 * zeigt die App die Knöpfe nicht. Je nach Browser geht der Ton dafür an
 * Google oder Apple – wie beim Diktieren über die Tastatur.
 */

const Erkennung = globalThis.SpeechRecognition || globalThis.webkitSpeechRecognition;

export const kannHoeren = typeof Erkennung === 'function';
export const kannSprechen = typeof globalThis.speechSynthesis !== 'undefined';

/* Hört zu, bis man aufhört zu reden (oder stopp() kommt).
 * beiText(text, fertig) bekommt den bisher erkannten Text, beiEnde(fehler)
 * kommt genau einmal am Schluss. */
export function hoere({ beiText, beiEnde, dauernd = false }) {
  const e = new Erkennung();
  e.lang = 'de-DE';
  e.interimResults = true;
  e.continuous = dauernd;
  e.maxAlternatives = 1;
  let fertig = '';
  let beendet = false;
  const ende = (fehler) => {
    if (beendet) return;
    beendet = true;
    beiEnde?.(fehler);
  };
  e.onresult = (ev) => {
    let vorlaeufig = '';
    for (let i = ev.resultIndex; i < ev.results.length; i++) {
      const r = ev.results[i];
      if (r.isFinal) fertig += r[0].transcript;
      else vorlaeufig += r[0].transcript;
    }
    beiText?.((fertig + vorlaeufig).trim(), !vorlaeufig);
  };
  e.onerror = (ev) => ende(ev.error === 'no-speech' || ev.error === 'aborted' ? null : ev.error || 'fehler');
  e.onend = () => ende(null);
  try {
    e.start();
  } catch (f) {
    ende(String(f?.name || 'fehler'));
  }
  return {
    stopp() {
      try { e.stop(); } catch { /* schon zu */ }
    },
    abbrechen() {
      beendet = true;
      try { e.abort(); } catch { /* schon zu */ }
    },
  };
}

/* Was vorgelesen wird: ohne Markdown, Codeblöcke nur erwähnt. */
export function alsSprechtext(text) {
  return String(text || '')
    .replace(/```[\s\S]*?```/g, ' (Den Code siehst du auf dem Bildschirm.) ')
    .replace(/`([^`]+)`/g, '$1')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^\s{0,3}#{1,6}\s+/gm, '')
    .replace(/^\s*[-*+]\s+/gm, '')
    .replace(/^\s*>\s?/gm, '')
    .replace(/\|/g, ' ')
    .replace(/(\*\*|__|\*|_|~~)(\S[\s\S]*?\S|\S)\1/g, '$2')
    .replace(/\n{2,}/g, '. ')
    .replace(/\s+/g, ' ')
    .trim();
}

function deutscheStimme() {
  const stimmen = speechSynthesis.getVoices();
  return stimmen.find((s) => /^de(-|_)DE/i.test(s.lang) && /premium|enhanced|neural|natural/i.test(s.name)) ||
    stimmen.find((s) => /^de(-|_)DE/i.test(s.lang)) ||
    stimmen.find((s) => /^de/i.test(s.lang)) || null;
}

/* iOS spricht nur, wenn das erste Vorlesen direkt aus einem Tipp kommt. */
export function sprechenFreischalten() {
  if (!kannSprechen) return;
  try {
    const u = new SpeechSynthesisUtterance(' ');
    u.volume = 0;
    speechSynthesis.speak(u);
  } catch { /* egal */ }
}

/* Liest vor; das Promise ist erfüllt, wenn es fertig oder abgebrochen ist.
 * Lange Texte in Sätzen, sonst bricht Chrome nach etwa 15 Sekunden ab. */
export function sprich(text) {
  if (!kannSprechen) return Promise.resolve();
  speechSynthesis.cancel();
  const saetze = alsSprechtext(text).match(/[^.!?]+[.!?]*\s*/g) || [];
  const stimme = deutscheStimme();
  return new Promise((fertig) => {
    let i = 0;
    const weiter = () => {
      if (i >= saetze.length) {
        fertig();
        return;
      }
      const u = new SpeechSynthesisUtterance(saetze[i++].trim());
      u.lang = 'de-DE';
      if (stimme) u.voice = stimme;
      u.onend = weiter;
      u.onerror = () => fertig();
      speechSynthesis.speak(u);
    };
    weiter();
  });
}

export function schweige() {
  if (kannSprechen) speechSynthesis.cancel();
}
