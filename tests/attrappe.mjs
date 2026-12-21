/*
 * Eine Attrappe für alles, was die App draußen anspricht:
 *
 *   /auth/v1/...    Supabase Auth (anmelden, erneuern, abmelden, wer bin ich)
 *   /v1/messages    die Anthropic-API, antwortet mit einem gestreamten Text
 *                   samt Denkschritt, wie die echte API
 *   /netz/<website>/<pfad>  „das Internet“ für produkt-bild: was in netz
 *                   unter "<website>/<pfad>" steht ({ status, kopf, koerper }),
 *                   sonst 404; jeder Abruf steht in netzAbrufe
 *
 * Jede Anfrage an /v1/messages wird mitgeschrieben, damit die Tests prüfen
 * können, was die Funktion wirklich verschickt hat. Es fließt kein Geld.
 *
 * Steuerwörter in der letzten Frage:
 *   „langsam“   die Antwort kommt in vielen kleinen Stücken (für „Stopp“)
 *   „endlos“    die Antwort tröpfelt über Minuten (für den Umstieg in den
 *               Hintergrund)
 *   „xss“       die Antwort enthält HTML, das nicht ausgeführt werden darf
 *   „beispiel“  eine längere Antwort mit allem, was Markdown hergibt
 *   „berater“   Opus fragt erst den Berater (advisor), dann kommt der Text
 *   „still“     1,5 s nichts vor dem Text (für den Herzschlag)
 *   „pause“     wie „berater“, aber die erste Antwort endet mit pause_turn;
 *               die Fortsetzung bringt den Rat und den Text
 */

const BEISPIEL = `Gern! Hier ein kurzer Überblick, wie du **Sauerteig** ansetzt.

## Was du brauchst

- 50 g Roggenmehl (Type 1150)
- 50 ml lauwarmes Wasser
- ein Glas mit lockerem Deckel

## Ablauf

1. Mehl und Wasser verrühren und *zugedeckt* warm stellen.
2. Jeden Tag die Hälfte wegnehmen und neu füttern.
3. Nach etwa fünf Tagen riecht er angenehm säuerlich.

| Tag | Geruch | Blasen |
|-----|--------|-------:|
| 1 | nach Mehl | kaum |
| 3 | leicht sauer | einige |
| 5 | säuerlich | viele |

> Tipp: Je wärmer, desto schneller.

Für die Temperatur kannst du dir notieren: \`26 °C\`. Und als Code:

\`\`\`python
for tag in range(1, 6):
    print(f"Tag {tag}: füttern")
\`\`\``;

import http from 'node:http';

export const NUTZER = {
  'amy@test.de': { id: '11111111-1111-4111-8111-111111111111', passwort: 'geheim-amy' },
  'ich@test.de': { id: '22222222-2222-4222-8222-222222222222', passwort: 'geheim-ich' },
  'gast@test.de': { id: '33333333-3333-4333-8333-333333333333', passwort: 'geheim-gast' },
};

const nachId = Object.fromEntries(Object.entries(NUTZER).map(([email, n]) => [n.id, { ...n, email }]));

function lesen(req) {
  return new Promise((gut) => {
    let daten = '';
    req.on('data', (s) => { daten += s; });
    req.on('end', () => gut(daten));
  });
}

const warte = (ms) => new Promise((r) => setTimeout(r, ms));

function letzteFrage(nachrichten) {
  // Die letzte echte Frage, nicht die Ergebnisse eigener Werkzeuge
  const n = nachrichten.findLast((m) => m.role === 'user' &&
    (typeof m.content === 'string' || m.content.some((b) => b.type === 'text'))) ??
    nachrichten.findLast((m) => m.role === 'user' && !m.content.some((b) => b.type === 'tool_result'));
  if (typeof n.content === 'string') return n.content;
  return n.content.filter((b) => b.type === 'text').map((b) => b.text).join('');
}

/* Die Antwort eines Stapel-Auftrags: „brief“ legt ein Artefakt an (danach
 * Text), „pause“ pausiert einmal, sonst Text mit Gedanken. */
let stapelNr = 0;
function stapelAntwort(s) {
  const p = s.params;
  const frage = letzteFrage(p.messages);
  const letzte = p.messages.at(-1);
  const nachWerkzeug = letzte.role === 'user' && Array.isArray(letzte.content) && letzte.content.some((b) => b.type === 'tool_result');
  const fortsetzung = letzte.role === 'assistant';
  const hat = (name) => (p.tools || []).some((t) => t.name === name);
  const nr = ++stapelNr;
  const nutzung = { input_tokens: 1000, output_tokens: 1000, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, service_tier: 'batch' };
  const basis = { id: `msg_stapel${nr}`, type: 'message', role: 'assistant', model: p.model, stop_sequence: null, usage: nutzung };
  if (/brief/i.test(frage) && hat('artefakt') && !nachWerkzeug) {
    return { ...basis, stop_reason: 'tool_use', content: [
      { type: 'text', text: 'Ich schreibe den Brief.' },
      { type: 'tool_use', id: `toolu_stapel${nr}`, name: 'artefakt', input: { titel: 'Brief im Hintergrund', art: 'dokument', sprache: '', inhalt: '# Brief\n\nHallo.' } }] };
  }
  if (/merk dir/i.test(frage) && hat('erinnerung') && !nachWerkzeug) {
    return { ...basis, stop_reason: 'tool_use', content: [
      { type: 'tool_use', id: `toolu_stapel${nr}`, name: 'erinnerung', input: { aktion: 'merken', text: frage.replace(/.*merk dir,?\s*/i, '') } }] };
  }
  if (/pause/i.test(frage) && !fortsetzung) {
    return { ...basis, stop_reason: 'pause_turn', content: [{ type: 'text', text: 'Erster Teil. ' }] };
  }
  return { ...basis, stop_reason: 'end_turn', content: [
    { type: 'thinking', thinking: 'Gründlich überlegt.', signature: `sig-stapel${nr}` },
    { type: 'text', text: `Antwort aus dem Hintergrund ${nr}. Du hast gefragt: ${frage}` }] };
}

export async function starteAttrappe() {
  const anfragen = [];
  const hochgeladen = [];
  const kosten = [];
  const nutzung = []; // { nutzer, art, zeit }
  const protokoll = []; // Zeilen von fragmal_protokoll
  const gedaechtnis = []; // { id, nutzer, text, zeit }
  let gedaechtnisId = 0;
  const modellAbfragen = [];
  const netz = new Map();
  const netzAbrufe = [];
  let zaehler = 0;
  // Stapel-Aufträge (Message Batches): id → { params, abfragen, abgebrochen }.
  // Ein Auftrag gilt nach `stapelRunden` Abfragen als fertig.
  const stapel = new Map();
  const steuerung = { stapelRunden: 1 };

  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    const cors = {
      'Access-Control-Allow-Origin': req.headers.origin || '*',
      'Access-Control-Allow-Headers': 'authorization, apikey, content-type, x-client-info',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    };
    if (req.method === 'OPTIONS') {
      res.writeHead(204, cors);
      res.end();
      return;
    }
    const json = (status, daten) => {
      res.writeHead(status, { ...cors, 'Content-Type': 'application/json' });
      res.end(JSON.stringify(daten));
    };
    const roh = await lesen(req);

    if (url.pathname.startsWith('/netz/')) {
      const [, , website, ...rest] = url.pathname.split('/');
      const wo = `${website}/${rest.join('/')}${url.search}`;
      netzAbrufe.push({ wo, kopf: req.headers, koerper: roh });
      const a = netz.get(wo);
      res.writeHead(a ? a.status ?? 200 : 404, a ? a.kopf ?? {} : { 'Content-Type': 'text/plain' });
      res.end(a ? a.koerper ?? '' : 'fehlt');
      return;
    }

    if (url.pathname === '/auth/v1/token') {
      const daten = JSON.parse(roh || '{}');
      if (url.searchParams.get('grant_type') === 'password') {
        const n = NUTZER[daten.email];
        if (!n || n.passwort !== daten.password) {
          json(400, { code: 400, error_code: 'invalid_credentials', msg: 'Invalid login credentials' });
          return;
        }
        json(200, {
          access_token: `tok-${n.id}`, refresh_token: `ref-${n.id}`, expires_in: 3600,
          user: { id: n.id, email: daten.email },
        });
        return;
      }
      const id = String(daten.refresh_token || '').replace(/^ref-/, '');
      if (!nachId[id]) {
        json(400, { error: 'invalid_grant' });
        return;
      }
      json(200, {
        access_token: `tok-${id}`, refresh_token: `ref-${id}`, expires_in: 3600,
        user: { id, email: nachId[id].email },
      });
      return;
    }

    if (url.pathname === '/auth/v1/logout') {
      res.writeHead(204, cors);
      res.end();
      return;
    }

    if (url.pathname === '/auth/v1/user') {
      const id = String(req.headers.authorization || '').replace(/^Bearer tok-/, '');
      if (!nachId[id] || req.headers.apikey !== 'sb_publishable_test') {
        json(401, { msg: 'invalid JWT' });
        return;
      }
      json(200, { id, email: nachId[id].email, role: 'authenticated' });
      return;
    }

    // Die Tabelle fragmal_kosten und ihre Summe (PostgREST), nur mit dem geheimen Schlüssel
    if (url.pathname.startsWith('/rest/v1/')) {
      if (req.headers.apikey !== 'sb_secret_test' || req.headers.authorization) {
        json(401, { message: 'Invalid API key' });
        return;
      }
      const daten = roh ? JSON.parse(roh) : {};
      if (url.pathname === '/rest/v1/fragmal_gedaechtnis') {
        const nutzer = (url.searchParams.get('nutzer') || '').replace(/^eq\./, '');
        if (req.method === 'GET') {
          json(200, gedaechtnis.filter((e) => e.nutzer === nutzer).map(({ id, text, zeit }) => ({ id, text, zeit })));
          return;
        }
        if (req.method === 'POST') {
          gedaechtnis.push({ id: ++gedaechtnisId, nutzer: daten.nutzer, text: daten.text, zeit: new Date().toISOString() });
          res.writeHead(201);
          res.end();
          return;
        }
        if (req.method === 'DELETE') {
          const id = url.searchParams.get('id');
          const text = url.searchParams.get('text');
          const passt = (e) => e.nutzer === nutzer &&
            (!id || (id === 'gt.0' ? e.id > 0 : `eq.${e.id}` === id)) && (!text || `eq.${e.text}` === text);
          const weg = gedaechtnis.filter(passt);
          for (const e of weg) gedaechtnis.splice(gedaechtnis.indexOf(e), 1);
          json(200, weg);
          return;
        }
      }
      if (url.pathname === '/rest/v1/fragmal_protokoll' && req.method === 'POST') {
        protokoll.push(daten);
        res.writeHead(201);
        res.end();
        return;
      }
      if (url.pathname === '/rest/v1/fragmal_nutzung' && req.method === 'POST') {
        nutzung.push({ ...daten, zeit: new Date().toISOString() });
        res.writeHead(201);
        res.end();
        return;
      }
      if (url.pathname === '/rest/v1/fragmal_kosten' && req.method === 'POST') {
        // Stapel-Aufträge: eindeutige Spalte stapel, doppelte werden übergangen
        if (url.searchParams.get('on_conflict') === 'stapel') {
          if (kosten.some((k) => k.stapel === daten.stapel)) {
            json(201, []);
            return;
          }
          const zeile = { ...daten, zeit: new Date().toISOString() };
          kosten.push(zeile);
          json(201, [zeile]);
          return;
        }
        kosten.push({ ...daten, zeit: new Date().toISOString() });
        res.writeHead(201);
        res.end();
        return;
      }
      if (url.pathname === '/rest/v1/rpc/fragmal_kosten_nach_app' && req.method === 'POST') {
        const seit = Date.parse(daten.seit);
        const summen = {};
        for (const k of kosten) {
          if (Date.parse(k.zeit) < seit) continue;
          const app = k.app ?? 'fragmal';
          summen[app] = (summen[app] ?? 0) + Number(k.usd);
        }
        json(200, Object.entries(summen).map(([app, usd]) => ({ app, usd })));
        return;
      }
    }

    // Wem ein Schlüssel gehört: Anthropic sagt es im Kopf anthropic-organization-id
    if (url.pathname === '/v1/models') {
      modellAbfragen.push(req.headers['x-api-key']);
      const org = { 'test-schluessel': 'org-tobi', 'sk-ant-boxenstopp-test': 'org-tobi', 'sk-ant-fremder-test': 'org-fremd' }[req.headers['x-api-key']];
      if (!org) {
        json(401, { type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } });
        return;
      }
      res.writeHead(200, { ...cors, 'Content-Type': 'application/json', 'anthropic-organization-id': org });
      res.end(JSON.stringify({ data: [{ id: 'claude-opus-5-5' }], has_more: false }));
      return;
    }

    // Files API: Hochladen (multipart), Angaben und Inhalt erzeugter Dateien
    if (url.pathname === '/v1/files' && req.method === 'POST') {
      const name = roh.match(/filename="([^"]*)"/)?.[1] || 'unbenannt';
      const id = `file_hoch${hochgeladen.length + 1}`;
      hochgeladen.push({ id, name, inhalt: roh });
      json(200, { id, type: 'file', filename: name, mime_type: 'text/csv', size_bytes: 20, created_at: '2026-12-15T00:00:00Z', downloadable: false });
      return;
    }
    if (url.pathname === '/v1/files/file_bild1') {
      json(200, { id: 'file_bild1', type: 'file', filename: 'diagramm.png', mime_type: 'image/png', size_bytes: 68, created_at: '2026-12-15T00:00:00Z', downloadable: true });
      return;
    }
    if (url.pathname === '/v1/files/file_bild1/content') {
      res.writeHead(200, { 'Content-Type': 'image/png' });
      res.end(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==', 'base64'));
      return;
    }

    // Message Batches: anlegen, Stand, Ergebnis, abbrechen
    if (url.pathname === '/v1/messages/batches' && req.method === 'POST') {
      const koerper = JSON.parse(roh);
      const id = `msgbatch_test${stapel.size + 1}`;
      stapel.set(id, { id, params: koerper.requests[0].params, koepfe: req.headers, abfragen: 0, abgebrochen: false });
      json(200, { id, type: 'message_batch', processing_status: 'in_progress', request_counts: { processing: 1, succeeded: 0, errored: 0, canceled: 0, expired: 0 }, created_at: new Date().toISOString(), results_url: null });
      return;
    }
    const stapelPfad = url.pathname.match(/^\/v1\/messages\/batches\/(msgbatch_\w+)(\/results|\/cancel)?$/);
    if (stapelPfad) {
      const s = stapel.get(stapelPfad[1]);
      if (!s) {
        json(404, { type: 'error', error: { type: 'not_found_error', message: 'not found' } });
        return;
      }
      if (stapelPfad[2] === '/cancel') {
        s.abgebrochen = true;
        json(200, { id: s.id, type: 'message_batch', processing_status: 'canceling' });
        return;
      }
      if (stapelPfad[2] === '/results') {
        res.writeHead(200, { 'Content-Type': 'application/binary' });
        res.end(`${JSON.stringify({ custom_id: 'antwort', result: s.abgebrochen ? { type: 'canceled' } : { type: 'succeeded', message: stapelAntwort(s) } })}\n`);
        return;
      }
      const fertig = s.abgebrochen || ++s.abfragen >= steuerung.stapelRunden;
      json(200, {
        id: s.id, type: 'message_batch', processing_status: fertig ? 'ended' : 'in_progress',
        request_counts: { processing: fertig ? 0 : 1, succeeded: fertig ? 1 : 0, errored: 0, canceled: 0, expired: 0 },
        created_at: new Date().toISOString(),
        results_url: fertig ? `http://${req.headers.host}/v1/messages/batches/${s.id}/results` : null,
      });
      return;
    }

    if (url.pathname === '/v1/messages') {
      const nr = ++zaehler;
      const koerper = JSON.parse(roh);
      const eintrag = {
        nr,
        koerper,
        koepfe: req.headers,
        abgebrochen: false,
        fertig: false,
      };
      anfragen.push(eintrag);
      // Das SDK ab 1.x schickt den Schlüssel als Bearer-Token, ältere als x-api-key.
      const schluessel = req.headers['x-api-key'] ||
        String(req.headers.authorization || '').replace(/^Bearer /, '');
      eintrag.schluessel = schluessel;
      if (schluessel !== 'test-schluessel') {
        json(401, { type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } });
        return;
      }
      res.on('close', () => { if (!eintrag.fertig) eintrag.abgebrochen = true; });

      const frage = letzteFrage(koerper.messages);
      // Fortsetzung nach pause_turn: Die letzte Nachricht ist die angefangene Antwort.
      const fortsetzung = koerper.messages.at(-1).role === 'assistant';
      let text = `Antwort ${nr}: Das ist **wichtig**.\n\n- erstens\n- zweitens\n\nDu hast gefragt: ${frage}`;
      if (/xss/i.test(frage)) text = 'Hier <img src=x onerror="window.__xss=1"> und <script>window.__xss=2</script> Ende.';
      if (/beispiel/i.test(frage)) text = BEISPIEL;
      const langsam = /langsam/i.test(frage);
      const endlos = /endlos/i.test(frage);
      const berater = /berater|pause/i.test(frage);
      const pausiert = /pause/i.test(frage) && !fortsetzung;
      // Eigene Werkzeuge: „merk dir“ → erinnerung, „brief“ → artefakt. Kommt
      // die Anfrage mit dem Ergebnis zurück, antwortet Claude mit Text.
      const nachWerkzeug = koerper.messages.at(-1).role === 'user' && Array.isArray(koerper.messages.at(-1).content) &&
        koerper.messages.at(-1).content.some((b) => b.type === 'tool_result');
      const hat = (name) => (koerper.tools || []).some((t) => t.name === name);
      const werkzeugAufruf = nachWerkzeug ? null
        : /merk dir/i.test(frage) && hat('erinnerung') ? { name: 'erinnerung', input: { aktion: 'merken', text: frage.replace(/.*merk dir,?\s*/i, '') } }
          : /vergiss/i.test(frage) && hat('erinnerung') ? { name: 'erinnerung', input: { aktion: 'vergessen', text: frage.replace(/.*vergiss,?\s*/i, '') } }
            : /brief/i.test(frage) && hat('artefakt') ? { name: 'artefakt', input: { titel: 'Brief an die Hausverwaltung', art: 'dokument', sprache: '', inhalt: '# Brief\n\nSehr geehrte Damen und Herren,\n\n**bitte** reparieren Sie die Heizung.' } }
              : /vergleiche/i.test(frage) && hat('helfer') ? { name: 'helfer', input: { auftraege: [
                { titel: 'Äpfel prüfen', auftrag: 'Teilauftrag Äpfel: Was spricht für Äpfel?' },
                { titel: 'Birnen prüfen', auftrag: 'Teilauftrag Birnen: Was spricht für Birnen?' }] } }
              : /webseite/i.test(frage) && hat('artefakt') ? { name: 'artefakt', input: { titel: 'Zähler', art: 'html', sprache: '', inhalt: '<button id="k" onclick="this.textContent=Number(this.textContent)+1">0</button>' } }
                : null;
      // „aktuell“: Claude sucht im Netz (nur, wenn die Websuche dabei ist)
      const sucht = /aktuell/i.test(frage) && !fortsetzung && (koerper.tools || []).some((t) => t.name === 'web_search');
      // „rechne“: Claude führt Code aus und erzeugt ein Diagramm
      const rechnet = /rechne/i.test(frage) && !fortsetzung && hat('code_execution');

      const stuecke = endlos ? Array.from({ length: 5000 }, (_, i) => `Wort${i} `)
        : langsam ? Array.from({ length: 200 }, (_, i) => `Wort${i} `) : text.match(/.{1,12}/gs);

      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'request-id': `req_${nr}` });
      const sende = (typ, daten) => res.write(`event: ${typ}\ndata: ${JSON.stringify({ type: typ, ...daten })}\n\n`);
      if (werkzeugAufruf) {
        sende('message_start', {
          message: { id: `msg_${nr}`, type: 'message', role: 'assistant', model: koerper.model, content: [], stop_reason: null, stop_sequence: null,
            usage: { input_tokens: 1000, output_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 } },
        });
        sende('content_block_start', { index: 0, content_block: { type: 'text', text: '' } });
        sende('content_block_delta', { index: 0, delta: { type: 'text_delta', text: 'Mache ich. ' } });
        sende('content_block_stop', { index: 0 });
        sende('content_block_start', { index: 1, content_block: { type: 'tool_use', id: `toolu_${nr}`, name: werkzeugAufruf.name, input: {} } });
        sende('content_block_delta', { index: 1, delta: { type: 'input_json_delta', partial_json: JSON.stringify(werkzeugAufruf.input) } });
        sende('content_block_stop', { index: 1 });
        sende('message_delta', { delta: { stop_reason: 'tool_use', stop_sequence: null }, usage: { output_tokens: 80 } });
        sende('message_stop', {});
        eintrag.fertig = true;
        res.end();
        return;
      }
      let index = 0;
      const block = (inhalt) => {
        sende('content_block_start', { index, content_block: inhalt });
        sende('content_block_stop', { index });
        index++;
      };

      sende('message_start', {
        message: {
          id: `msg_${nr}`, type: 'message', role: 'assistant', model: koerper.model, content: [],
          stop_reason: null, stop_sequence: null,
          usage: { input_tokens: 1000, output_tokens: 1, cache_creation_input_tokens: 0, cache_read_input_tokens: 2000 },
        },
      });
      if (!fortsetzung) {
        sende('content_block_start', { index, content_block: { type: 'thinking', thinking: '', signature: '' } });
        // „gedanken“: eine Zusammenfassung der Gedanken (display: summarized)
        if (/gedanken/i.test(frage)) {
          sende('content_block_delta', { index, delta: { type: 'thinking_delta', thinking: 'Ich überlege, **was gemeint ist**.' } });
        }
        sende('content_block_delta', { index, delta: { type: 'signature_delta', signature: `sig-${nr}` } });
        sende('content_block_stop', { index });
        index++;
      }
      sende('ping', {});
      // „still“: lange nichts, wie wenn Claude lange nachdenkt
      if (/still/i.test(frage)) await warte(1500);
      // Der Berater: Opus ruft das Werkzeug advisor, der Rat kommt verschlüsselt.
      if (berater && !fortsetzung) {
        block({ type: 'server_tool_use', id: `srvtoolu_${nr}`, name: 'advisor', input: {} });
      }
      if (pausiert) {
        sende('message_delta', { delta: { stop_reason: 'pause_turn', stop_sequence: null }, usage: { output_tokens: 50 } });
        sende('message_stop', {});
        eintrag.fertig = true;
        res.end();
        return;
      }
      if (berater) {
        const zu = fortsetzung
          ? koerper.messages.at(-1).content.find((b) => b.type === 'server_tool_use').id
          : `srvtoolu_${nr}`;
        block({
          type: 'advisor_tool_result', tool_use_id: zu,
          content: { type: 'advisor_redacted_result', encrypted_content: `enc-${nr}`, stop_reason: 'end_turn' },
        });
      }
      const QUELLE = { url: 'https://beispiel.de/nachrichten', title: 'Beispiel-Nachrichten' };
      if (rechnet) {
        sende('content_block_start', { index, content_block: { type: 'server_tool_use', id: `srvtoolu_c${nr}`, name: 'bash_code_execution', input: {} } });
        sende('content_block_delta', { index, delta: { type: 'input_json_delta', partial_json: '{"command":"python3 -c \\"print(6*7)\\""}' } });
        sende('content_block_stop', { index });
        index++;
        block({
          type: 'bash_code_execution_tool_result', tool_use_id: `srvtoolu_c${nr}`,
          content: { type: 'bash_code_execution_result', stdout: '42\n', stderr: '', return_code: 0,
            content: [{ type: 'bash_code_execution_output', file_id: 'file_bild1' }] },
        });
      }
      if (sucht) {
        sende('content_block_start', { index, content_block: { type: 'server_tool_use', id: `srvtoolu_s${nr}`, name: 'web_search', input: {} } });
        sende('content_block_delta', { index, delta: { type: 'input_json_delta', partial_json: '{"query":"aktuelle Nachrichten"}' } });
        sende('content_block_stop', { index });
        index++;
        block({
          type: 'web_search_tool_result', tool_use_id: `srvtoolu_s${nr}`,
          content: [
            { type: 'web_search_result', ...QUELLE, encrypted_content: 'enc', page_age: '1 day' },
            { type: 'web_search_result', url: 'https://zweite.de/', title: 'Zweite Seite', encrypted_content: 'enc2', page_age: null },
          ],
        });
      }
      sende('content_block_start', { index, content_block: { type: 'text', text: '', ...(sucht ? { citations: [] } : {}) } });
      if (sucht) {
        sende('content_block_delta', { index, delta: { type: 'citations_delta', citation: { type: 'web_search_result_location', ...QUELLE, cited_text: 'Heute ist viel los.', encrypted_index: 'ei' } } });
      }
      for (const s of stuecke) {
        if (res.destroyed) return;
        sende('content_block_delta', { index, delta: { type: 'text_delta', text: s } });
        await warte(langsam || endlos ? 40 : 5);
      }
      sende('content_block_stop', { index });
      const usage = { output_tokens: 500, ...(sucht ? { server_tool_use: { web_search_requests: 1 } } : {}) };
      if (berater) {
        usage.iterations = [
          { type: 'message', input_tokens: 1000, output_tokens: 500, cache_creation_input_tokens: 0, cache_read_input_tokens: 2000 },
          { type: 'advisor_message', model: 'claude-fable-5-2', input_tokens: 3000, output_tokens: 800, cache_creation_input_tokens: 0, cache_read_input_tokens: 0 },
        ];
      }
      sende('message_delta', {
        delta: { stop_reason: 'end_turn', stop_sequence: null,
          ...(hat('code_execution') ? { container: { id: 'container_test1', expires_at: new Date(Date.now() + 3_600_000).toISOString() } } : {}) },
        usage,
      });
      sende('message_stop', {});
      eintrag.fertig = true;
      res.end();
      return;
    }

    json(404, { msg: 'unbekannt' });
  });

  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  return {
    url: `http://127.0.0.1:${port}`,
    anfragen,
    stapel,
    steuerung,
    hochgeladen,
    kosten,
    nutzung,
    protokoll,
    gedaechtnis,
    modellAbfragen,
    netz,
    netzAbrufe,
    schliessen: () => new Promise((r) => { server.closeAllConnections(); server.close(r); }),
  };
}
