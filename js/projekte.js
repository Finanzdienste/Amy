/*
 * Projekte, wie bei Claude: Gespräche zu einem Thema mit eigenen Anweisungen
 * und Dateien. Ein Projekt liegt wie die Gespräche nur auf diesem Gerät
 * (Einstellung „projekte“ in store.js):
 *
 *   { id, name, anweisungen, dateien: [{ art, name, medienTyp, daten }], erstellt }
 *
 * Ein neues Gespräch im Projekt hält Name, Anweisungen und Dateien in seinem
 * Kontext fest (kontext.projekt). Die Funktion setzt die Anweisungen in den
 * Systemtext und die Dateien vor die erste Frage – ändert man das Projekt,
 * gilt das ab dem nächsten neuen Gespräch darin.
 */

import { maskiere } from './markdown.js';

export function neuesProjekt(name) {
  return {
    id: crypto.randomUUID?.() ?? `${Date.now()}-${Math.random().toString(36).slice(2)}`,
    name: String(name || 'Neues Projekt').trim().slice(0, 80) || 'Neues Projekt',
    anweisungen: '',
    dateien: [],
    erstellt: Date.now(),
  };
}

/* Was ein neues Gespräch vom Projekt mitbekommt */
export function projektKontext(p) {
  return {
    name: p.name,
    anweisungen: p.anweisungen,
    dateien: p.dateien.map(({ art, name, medienTyp, daten }) => ({ art, name, medienTyp, daten })),
  };
}

const zeichen = (d) => (d.art === 'pdf' ? 'PDF' : d.art === 'bild' ? 'BILD' : 'TXT');

const SYMBOLE = [
  '<path d="M5 6.5h14v13H5zM5 10h14M9 4v4M15 4v4"/>',
  '<path d="M4.5 11 12 4.5l7.5 6.5V19.5h-15z"/>',
  '<path d="M8 4h8M6 7h12"/><rect x="4" y="10" width="16" height="10" rx="2.5"/>',
  '<path d="M5 17c3-8 5-9 6-6s-1 6 2 4 3-7 6-6"/>',
  '<path d="M3 9.5 12 5l9 4.5-9 4.5zM7 11.5v4.5c3 2 7 2 10 0v-4.5"/>',
];

/* Zuletzt benutzt: das jüngste Gespräch darin, sonst wann es angelegt wurde */
function zuletzt(p, gespraeche) {
  return Math.max(p.erstellt || 0, ...gespraeche.filter((g) => g.projekt === p.id).map((g) => g.geaendert || 0));
}

export function uebersichtHtml(projekte, gespraeche, sortierung = 'zuletzt') {
  const sortiert = [...projekte].sort(sortierung === 'name'
    ? (a, b) => a.name.localeCompare(b.name, 'de')
    : (a, b) => zuletzt(b, gespraeche) - zuletzt(a, gespraeche));
  const karten = sortiert.map((p) => {
    const anzahl = gespraeche.filter((g) => g.projekt === p.id).length;
    return `<button type="button" class="projekt-karte" data-act="projekt-oeffnen" data-id="${p.id}">
      <strong>${maskiere(p.name)}</strong>
      <span>${anzahl === 1 ? '1 Chat' : `${anzahl} Chats`} · ${p.dateien.length === 1 ? '1 Datei' : `${p.dateien.length} Dateien`}</span>
      ${p.anweisungen.trim() ? `<em>${maskiere(p.anweisungen.trim().slice(0, 120))}</em>` : ''}
    </button>`;
  }).join('');
  const leer = `<div class="bereich-leer">
      <div class="symbol-reihe" aria-hidden="true">${SYMBOLE.map((d, i) => `<span${i === 2 ? ' class="an"' : ''}><svg viewBox="0 0 24 24">${d}</svg></span>`).join('')}</div>
      <h3>Erstelle dein erstes Projekt</h3>
      <p>In Projekten sammelst du Chats zu einem Thema, mit eigenen Anweisungen und Dateien –
        ideal für größere, fortlaufende Vorhaben.</p>
      <button type="button" class="knopf-weiss" data-act="projekt-erstellen">Projekt erstellen</button>
    </div>`;
  return `<div class="bereich">
    <h2 class="gross-titel">Projekte</h2>
    <div class="blatt">
      ${karten ? `<button type="button" class="knopf-weiss klein" data-act="projekt-erstellen">＋ Projekt erstellen</button>
      <div class="projekt-liste">${karten}</div>` : leer}
    </div>
  </div>`;
}

export function projektHtml(p, gespraeche) {
  const liste = gespraeche.filter((g) => g.projekt === p.id);
  return `<div class="projekte projekt-seite">
    <button type="button" class="link" data-act="projekte">‹ Alle Projekte</button>
    <input class="projekt-titel" id="projekt-titel" value="${maskiere(p.name)}" maxlength="80" aria-label="Name des Projekts">
    <h3>Anweisungen</h3>
    <textarea id="projekt-anweisungen" rows="4" maxlength="8000"
      placeholder="Was Claude in diesem Projekt immer beachten soll, z. B. „Antworte kurz und auf Englisch.“">${maskiere(p.anweisungen)}</textarea>
    <h3>Dateien</h3>
    <div class="projekt-dateien">${p.dateien.map((d, i) => `<div class="anhang pdf">
      <span class="pdf-zeichen" aria-hidden="true">${zeichen(d)}</span><span class="anhang-name">${maskiere(d.name)}</span>
      <button type="button" class="anhang-weg" data-act="projekt-datei-weg" data-index="${i}" aria-label="${maskiere(d.name)} entfernen">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button></div>`).join('')}
      <button type="button" class="knopf-leise" data-act="projekt-datei">＋ Datei</button>
      <input type="file" id="projekt-datei" accept="image/*,application/pdf,.txt,.md,.csv,.json,text/plain" multiple hidden>
    </div>
    <p class="anhang-fehler" id="projekt-fehler" role="alert" hidden></p>
    <h3>Gespräche</h3>
    <div class="projekt-gespraeche">${liste.map((g) => `<button type="button" class="eintrag-knopf projekt-gespraech" data-act="oeffne" data-id="${g.id}">
      <span class="eintrag-titel">${maskiere(g.titel || 'Ohne Titel')}</span></button>`).join('') ||
      '<p class="klein">Noch keine. Schreib unten eine Frage, dann beginnt das erste Gespräch in diesem Projekt.</p>'}</div>
    <button type="button" class="knopf-leise gefahr" data-act="projekt-loeschen">Projekt löschen</button>
  </div>`;
}
