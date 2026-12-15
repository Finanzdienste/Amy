/*
 * Artefakte, wie bei Claude: Längere Inhalte (Briefe, Pläne, Code, kleine
 * Webseiten, Grafiken) schreibt Claude mit dem Werkzeug „artefakt“. Die App
 * zeigt sie als Karte im Gespräch und groß in einer eigenen Ansicht daneben.
 *
 * Ein Artefakt steht als tool_use-Block in einer Antwort:
 *   { type: 'tool_use', name: 'artefakt', input: { titel, art, sprache, inhalt } }
 * art ist dokument (Markdown), code, html oder svg. Schickt Claude ein
 * Artefakt mit demselben Titel neu, ist das eine neue Version davon.
 *
 * Webseiten und Grafiken laufen in einem abgeschotteten Rahmen (sandbox ohne
 * allow-same-origin): Sie kommen nicht an die Anmeldung, die Gespräche oder
 * den Speicher der App.
 */

import { markdownZuHtml, maskiere } from './markdown.js';

export const ARTEN = {
  dokument: { name: 'Dokument', endung: 'md', typ: 'text/markdown' },
  code: { name: 'Code', endung: 'txt', typ: 'text/plain' },
  html: { name: 'Webseite', endung: 'html', typ: 'text/html' },
  svg: { name: 'Grafik', endung: 'svg', typ: 'image/svg+xml' },
};

const ENDUNGEN = {
  javascript: 'js', js: 'js', typescript: 'ts', python: 'py', html: 'html', css: 'css', json: 'json',
  bash: 'sh', shell: 'sh', sql: 'sql', java: 'java', kotlin: 'kt', swift: 'swift', go: 'go', rust: 'rs',
};

function alsArtefakt(block, index, nr) {
  const e = block?.input || {};
  const art = ARTEN[e.art] ? e.art : 'dokument';
  return {
    index, nr, art,
    titel: String(e.titel || 'Ohne Titel').slice(0, 200),
    sprache: String(e.sprache || ''),
    inhalt: String(e.inhalt ?? ''),
  };
}

/* Alle Artefakte eines Gesprächs, in der Reihenfolge, in der sie kamen.
 * index: Nachricht, nr: Block in der Nachricht. */
export function artefakteIn(nachrichten = []) {
  const liste = [];
  nachrichten.forEach((n, index) => {
    if (n.role !== 'assistant' || !Array.isArray(n.content)) return;
    n.content.forEach((b, nr) => {
      if (b?.type === 'tool_use' && b.name === 'artefakt') liste.push(alsArtefakt(b, index, nr));
    });
  });
  return liste;
}

/* Die Versionen eines Artefakts: alle mit demselben Titel. */
export function versionenVon(nachrichten, a) {
  return artefakteIn(nachrichten).filter((x) => x.titel === a.titel);
}

export function karteHtml(a) {
  return `<button type="button" class="artefakt-karte" data-act="artefakt-zeigen" data-index="${a.index}" data-nr="${a.nr}">
    <span class="artefakt-zeichen" aria-hidden="true">${a.art === 'code' ? '&lt;/&gt;' : a.art === 'html' ? '◱' : a.art === 'svg' ? '◇' : '¶'}</span>
    <span class="artefakt-karte-text"><strong>${maskiere(a.titel)}</strong>
      <span>${ARTEN[a.art].name}${a.sprache ? ` · ${maskiere(a.sprache)}` : ''} · zum Öffnen tippen</span></span>
  </button>`;
}

/* Der Inhalt der großen Ansicht. */
export function inhaltHtml(a) {
  if (a.art === 'dokument') return `<div class="md artefakt-dokument">${markdownZuHtml(a.inhalt)}</div>`;
  if (a.art === 'code') {
    return `<pre class="artefakt-code"><code>${maskiere(a.inhalt)}</code></pre>`;
  }
  const seite = a.art === 'svg'
    ? `<!doctype html><meta charset="utf-8"><style>html,body{margin:0;height:100%;display:grid;place-items:center;background:#fff}svg{max-width:100%;max-height:100%}</style>${a.inhalt}`
    : a.inhalt;
  // Webseiten dürfen Skripte ausführen, Grafiken nicht – beide ohne Zugriff auf die App
  const sandbox = a.art === 'html' ? 'allow-scripts allow-forms allow-modals' : '';
  return `<iframe class="artefakt-rahmen" title="${maskiere(a.titel)}" sandbox="${sandbox}" srcdoc="${maskiere(seite)}"></iframe>`;
}

export function dateiVon(a) {
  const endung = a.art === 'code' ? (ENDUNGEN[a.sprache.toLowerCase()] || 'txt') : ARTEN[a.art].endung;
  const name = `${a.titel.replace(/[\\/:*?"<>|]+/g, '').trim() || 'artefakt'}.${endung}`;
  return { name, blob: new Blob([a.inhalt], { type: `${ARTEN[a.art].typ};charset=utf-8` }) };
}
