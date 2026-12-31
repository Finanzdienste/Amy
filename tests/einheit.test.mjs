/*
 * Prüfungen ohne Browser: Markdown, das Zerlegen des Antwortstroms und die
 * Kostenrechnung.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { markdownZuHtml, maskiere } from '../js/markdown.js';
import { textAus, zerlegeSSE } from '../js/api.js';
import { alsDollar, kostenUSD } from '../js/kosten.js';

const md = markdownZuHtml;

test('maskiert HTML vollständig', () => {
  assert.equal(maskiere(`<a href="x">'&'</a>`), '&lt;a href=&quot;x&quot;&gt;&#39;&amp;&#39;&lt;/a&gt;');
});

test('HTML und Skripte in Antworten bleiben Text', () => {
  const html = md('Hallo <img src=x onerror="alert(1)"> <script>alert(2)</script>');
  assert.ok(!html.includes('<img'));
  assert.ok(!html.includes('<script'));
  assert.ok(html.includes('&lt;img'));
});

test('Links nur zu http, https und mailto', () => {
  assert.equal(md('[gut](https://example.org/a?b=1&c=2)'),
    '<p><a href="https://example.org/a?b=1&amp;c=2" target="_blank" rel="noopener noreferrer">gut</a></p>');
  assert.ok(!md('[böse](javascript:alert(1))').includes('<a'));
  assert.ok(!md('[böse](data:text/html,x)').includes('<a'));
  assert.ok(md('[Mail](mailto:a@b.de)').includes('href="mailto:a@b.de"'));
  // Anführungszeichen können das Attribut nicht verlassen
  assert.ok(!md('[x](https://a.de/"onmouseover="alert(1))').includes('" onmouseover'));
});

test('nackte Adressen werden Links, Satzzeichen bleiben draußen', () => {
  assert.equal(md('Siehe https://example.org/pfad.'),
    '<p>Siehe <a href="https://example.org/pfad" target="_blank" rel="noopener noreferrer">https://example.org/pfad</a>.</p>');
  assert.ok(md('(https://de.wikipedia.org/wiki/Test_(Begriff))').includes('href="https://de.wikipedia.org/wiki/Test_(Begriff)"'));
});

test('fett, kursiv, durchgestrichen, Code', () => {
  assert.equal(md('**fett** und *kursiv* und ~~weg~~ und `a<b`'),
    '<p><strong>fett</strong> und <em>kursiv</em> und <del>weg</del> und <code>a&lt;b</code></p>');
  assert.equal(md('snake_case_name bleibt'), '<p>snake_case_name bleibt</p>');
  assert.equal(md('2*3*4'), '<p>2*3*4</p>');
  assert.equal(md('`**nicht fett**`'), '<p><code>**nicht fett**</code></p>');
});

test('Absätze und Zeilenumbrüche', () => {
  assert.equal(md('eins\nzwei\n\ndrei'), '<p>eins<br>zwei</p><p>drei</p>');
});

test('Überschriften und Trennlinie', () => {
  assert.equal(md('## Titel\n\n---\n\nText'), '<h2>Titel</h2><hr><p>Text</p>');
});

test('Listen, auch verschachtelt und nummeriert', () => {
  assert.equal(md('- a\n- b\n  - b1\n  - b2\n- c'),
    '<ul><li>a</li><li>b<ul><li>b1</li><li>b2</li></ul></li><li>c</li></ul>');
  assert.equal(md('1. eins\n2. zwei'), '<ol><li>eins</li><li>zwei</li></ol>');
  assert.equal(md('3. drei\n4. vier'), '<ol start="3"><li>drei</li><li>vier</li></ol>');
  assert.equal(md('Liste:\n- a\n- b'), '<p>Liste:</p><ul><li>a</li><li>b</li></ul>');
});

test('Listenpunkte mit mehreren Absätzen', () => {
  assert.equal(md('1. Erster\n\n   Mehr dazu\n2. Zweiter'),
    '<ol><li>Erster<p>Mehr dazu</p></li><li>Zweiter</li></ol>');
});

test('Codeblock, auch wenn er noch nicht geschlossen ist', () => {
  assert.equal(md('```js\nconst a = 1 < 2;\n```'),
    '<pre><code class="sprache-js">const a = 1 &lt; 2;</code></pre>');
  assert.equal(md('```\nnoch offen'), '<pre><code>noch offen</code></pre>');
  assert.equal(md('```\n**nicht fett**\n```'), '<pre><code>**nicht fett**</code></pre>');
});

test('Zitate', () => {
  assert.equal(md('> zitiert\n> weiter'), '<blockquote><p>zitiert<br>weiter</p></blockquote>');
});

test('Tabellen', () => {
  const html = md('| A | B |\n|:--|--:|\n| 1 | **2** |\n| 3 | 4 |');
  assert.equal(html,
    '<div class="tabelle"><table><thead><tr><th>A</th><th style="text-align:right">B</th></tr></thead>' +
    '<tbody><tr><td>1</td><td style="text-align:right"><strong>2</strong></td></tr>' +
    '<tr><td>3</td><td style="text-align:right">4</td></tr></tbody></table></div>');
  assert.ok(md('| A |\n|:-:|\n| 1 |').includes('<th style="text-align:center">A</th>'));
});

test('halbe Tabelle beim Mitlesen bricht nichts', () => {
  assert.equal(md('| A | B |'), '<p>| A | B |</p>');
});

test('Steuerzeichen im Text stören die Platzhalter nicht', () => {
  assert.equal(md('a\u00010\u0002b `c`'), '<p>a0b <code>c</code></p>');
});

test('Antwortstrom: Ereignisse und Rest', () => {
  const { ereignisse, rest } = zerlegeSSE('data: {"t":"text","d":"Hal"}\n\n: ping\n\ndata: {"t":"te');
  assert.deepEqual(ereignisse, [{ t: 'text', d: 'Hal' }]);
  assert.equal(rest, 'data: {"t":"te');
  const weiter = zerlegeSSE(`${rest}xt","d":"lo"}\n\n`);
  assert.deepEqual(weiter.ereignisse, [{ t: 'text', d: 'lo' }]);
  assert.equal(weiter.rest, '');
});

test('sichtbarer Text einer Antwort', () => {
  assert.equal(textAus([
    { type: 'thinking', thinking: '', signature: 's' },
    { type: 'text', text: 'Hallo ' },
    { type: 'text', text: 'Welt' },
  ]), 'Hallo Welt');
  assert.equal(textAus('nur Text'), 'nur Text');
});

test('Kosten', () => {
  const usd = kostenUSD({ input_tokens: 1_000_000, cache_read_input_tokens: 1_000_000, cache_creation_input_tokens: 0, output_tokens: 100_000 });
  assert.ok(Math.abs(usd - (4 + 0.2 + 2)) < 1e-9);
  assert.equal(kostenUSD(null), 0);
  // Der Berater mit Fables Preisen, mehrere Teile werden addiert
  const mitBerater = kostenUSD({
    input_tokens: 0, output_tokens: 0,
    iterations: [{ type: 'advisor_message', model: 'claude-fable-5-2', input_tokens: 1_000_000, output_tokens: 1_000_000 }],
  });
  assert.ok(Math.abs(mitBerater - 48) < 1e-9);
  assert.ok(Math.abs(kostenUSD([{ output_tokens: 1_000_000 }, { output_tokens: 1_000_000 }]) - 40) < 1e-9);
  // Antwortet Fable selbst, gilt Fables Preis
  assert.ok(Math.abs(kostenUSD({ input_tokens: 1_000_000, output_tokens: 1_000_000 }, 'claude-fable-5-2') - 48) < 1e-9);
  // Sonnet und Haiku mit ihren Preisen, Sonnets Berater mit Fables
  assert.ok(Math.abs(kostenUSD({ input_tokens: 1_000_000, cache_read_input_tokens: 1_000_000, output_tokens: 1_000_000 }, 'claude-sonnet-5-5') - 12.1) < 1e-9);
  assert.ok(Math.abs(kostenUSD({ input_tokens: 1_000_000, output_tokens: 1_000_000 }, 'claude-haiku-5-5') - 0.6) < 1e-9);
  // Weitere Modelle: Opus 5 und 4.8 zu 5 $ / 25 $, Sonnet 5 mit 0,20 $ für den Zwischenspeicher
  assert.ok(Math.abs(kostenUSD({ input_tokens: 1_000_000, output_tokens: 1_000_000 }, 'claude-opus-5') - 30) < 1e-9);
  assert.ok(Math.abs(kostenUSD({ input_tokens: 1_000_000, output_tokens: 1_000_000 }, 'claude-opus-4-8') - 30) < 1e-9);
  assert.ok(Math.abs(kostenUSD({ cache_read_input_tokens: 1_000_000 }, 'claude-sonnet-5') - 0.2) < 1e-9);
  assert.ok(Math.abs(kostenUSD({ output_tokens: 0, iterations: [{ type: 'advisor_message', model: 'claude-fable-5-2', output_tokens: 1_000_000 }] }, 'claude-sonnet-5-5') - 40) < 1e-9);
  assert.equal(alsDollar(0.004), 'unter 1 Cent');
});

test('die Funktion rechnet mit denselben Preisen wie die App', async () => {
  const { readFile } = await import('node:fs/promises');
  const app = await readFile(new URL('../js/kosten.js', import.meta.url), 'utf8');
  const funktion = await readFile(new URL('../supabase/functions/amy-chat/kosten.js', import.meta.url), 'utf8');
  assert.equal(funktion, app, 'supabase/functions/amy-chat/kosten.js ist eine Kopie von js/kosten.js');
});

test('Anhänge: Blöcke für die API und zurück zum Anzeigen', async () => {
  const { inhaltMit, anhaengeAus } = await import('../js/anhaenge.js');
  const bild = { art: 'bild', name: 'a.png', medienTyp: 'image/jpeg', daten: 'QUJD' };
  const pdf = { art: 'pdf', name: 'b.pdf', medienTyp: 'application/pdf', daten: 'REVG' };
  assert.equal(inhaltMit('nur Text'), 'nur Text');
  const inhalt = inhaltMit('Und?', [bild, pdf]);
  assert.deepEqual(inhalt, [
    { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: 'QUJD' } },
    { type: 'document', source: { type: 'base64', media_type: 'application/pdf', data: 'REVG' }, title: 'b.pdf' },
    { type: 'text', text: 'Und?' },
  ]);
  assert.equal(inhaltMit('  ', [pdf]).length, 1, 'ohne Text kein leerer Textblock');
  assert.deepEqual(anhaengeAus(inhalt).map((a) => [a.art, a.name]), [['bild', 'Foto'], ['pdf', 'b.pdf']]);
  assert.deepEqual(anhaengeAus('Text'), []);
});

test('Versionen: neu, wechseln, tiefer liegende bleiben beim Wechseln erhalten', async () => {
  const { neueVariante, wechsleVariante, variantenAn } = await import('../js/verlauf.js');
  const f = (t) => ({ role: 'user', content: t });
  const a = (t) => ({ role: 'assistant', content: [{ type: 'text', text: t }] });
  const g = { nachrichten: [f('1'), a('A1'), f('2'), a('A2')] };
  // Antwort 2 neu erzeugen
  neueVariante(g, 3, [a('A2b')]);
  assert.deepEqual(variantenAn(g, 3), { aktiv: 1, anzahl: 2 });
  // Frage 1 bearbeiten: tiefer liegende Version gehört zum alten Weg
  neueVariante(g, 0, [f('1b'), a('A1b')]);
  assert.deepEqual(g.nachrichten.map((n) => n.content[0]?.text ?? n.content), ['1b', 'A1b']);
  assert.equal(variantenAn(g, 3), null);
  // Zurück zum alten Weg: dort ist auch die zweite Antwort samt ihrer Versionen wieder da
  assert.ok(wechsleVariante(g, 0, 0));
  assert.deepEqual(g.nachrichten.map((n) => n.content[0]?.text ?? n.content), ['1', 'A1', '2', 'A2b']);
  assert.deepEqual(variantenAn(g, 3), { aktiv: 1, anzahl: 2 });
  assert.ok(wechsleVariante(g, 3, 0));
  assert.equal(g.nachrichten.at(-1).content[0].text, 'A2');
  // Und wieder zum neuen Weg
  assert.ok(wechsleVariante(g, 0, 1));
  assert.equal(g.nachrichten.length, 2);
  assert.equal(wechsleVariante(g, 0, 5), false);
  assert.equal(variantenAn({ nachrichten: [] }, 0), null);
});

test('Kosten: eine Websuche kostet 1 Cent extra', () => {
  assert.ok(Math.abs(kostenUSD({ input_tokens: 0, output_tokens: 0, server_tool_use: { web_search_requests: 3 } }) - 0.03) < 1e-9);
});

test('Service Worker löscht nur eigene alte Vorräte, nicht die der anderen Apps (21.12.2026)', async () => {
  const { readFile } = await import('node:fs/promises');
  const sw = await readFile(new URL('../sw.js', import.meta.url), 'utf8');
  assert.ok(sw.includes("namen.filter((n) => n.startsWith('fragmal-') && n !== CACHE)"));
  // … und den eigenen, wenn er beim Füllen nicht fertig wurde
  assert.deepEqual(sw.match(/caches\.delete\([^)]*\)/g).sort(), ['caches.delete(CACHE)', 'caches.delete(n)']);
  assert.match(sw, /const CACHE = `fragmal-\$\{VERSION\}`/);
});

test('VERSION im Service Worker zählt mit FASSUNG und der Seite mit – daran merkt die offene App die neue Fassung (Fassung 24, 25)', async () => {
  const { readFile } = await import('node:fs/promises');
  const sw = await readFile(new URL('../sw.js', import.meta.url), 'utf8');
  const app = await readFile(new URL('../js/app.js', import.meta.url), 'utf8');
  const seite = await readFile(new URL('../index.html', import.meta.url), 'utf8');
  const fassung = app.match(/export const FASSUNG = '(\d+)';/)[1];
  // Passt eine der drei nicht, richtet sich die neue Fassung auf keinem Gerät ein (fuellen() in sw.js)
  assert.equal(sw.match(/const VERSION = '(v\d+)';/)[1], `v${fassung}`);
  assert.equal(seite.match(/var SEITE = \{ fassung: '(v\d+)'/)[1], `v${fassung}`, 'die Fassung oben in index.html auch');
  // Und der Worker übernimmt sofort, sonst käme das Neuladen nie
  assert.ok(sw.includes('self.skipWaiting()') && sw.includes('self.clients.claim()'));
  // … und bittet nach zwei Sekunden noch einmal darum (Fassung 25, der Grund steht in sw.js)
  assert.ok(sw.includes('setTimeout(() => self.skipWaiting(), 2000)'));
});
