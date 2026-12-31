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
  // sitzungen: was beim Anlegen der nächsten Sitzungen passiert, der Reihe nach –
  //   { warten: ms }      dauert so lange
  //   { status: 529 }     abgelehnt, es entsteht keine
  //   { status: 500, trotzdem: true }  ein Fehler, aber entstanden ist sie
  //   { verloren: true }  sie entsteht, aber die Antwort kommt nicht an
  // ohneListe: 503        die Liste der Sitzungen antwortet mit diesem Fehler
  // kaputt: { starts: 500 }  eine Tabelle antwortet mit diesem Fehler
  const steuerung = { stapelRunden: 1, agentRunden: 1, sitzungen: [], ohneListe: null, kaputt: {} };
  const tabellen = { aufgaben: [], plaene: [], einstellung: [], starts: [] };
  // Managed Agents: Umgebungen, Agenten, Sitzungen mit ihren Ereignissen,
  // geplante Aufgaben (deployments) und ihre Läufe
  const agenten = { umgebungen: [], agenten: [], sitzungen: new Map(), plaene: new Map(), laeufe: [], gesendet: [] };
  let agentNr = 0;
  const evt = (s, e) => { s.ereignisse.push({ id: `sevt_${s.id.slice(5)}x${s.ereignisse.length + 1}`, processed_at: new Date().toISOString(), ...e }); };
  /* Was Claude in der Attrappe tut: „erlaubnis“ fragt vor einem Befehl, sonst
   * schreibt es eine Datei und meldet sich. Mit agentRunden > 1 läuft die
   * Sitzung so viele Abfragen lang. */
  const agentArbeitet = (s, text) => {
    evt(s, { type: 'session.status_running' });
    if (/erlaubnis/i.test(text) && !s.gefragt) {
      s.gefragt = true;
      evt(s, { type: 'agent.tool_use', name: 'bash', input: { command: 'rm -rf alt/' }, evaluated_permission: 'ask' });
      s.halt = { type: 'session.status_idle', stop_reason: { type: 'requires_action', event_ids: [s.ereignisse.at(-1).id] } };
    } else {
      evt(s, { type: 'agent.tool_use', name: 'write', input: { file_path: '/mnt/session/outputs/ergebnis.md' }, evaluated_permission: 'allow' });
      evt(s, { type: 'agent.tool_result', tool_use_id: s.ereignisse.at(-1).id, content: [{ type: 'text', text: 'geschrieben' }] });
      s.datei = true;
      s.text = `Erledigt: ${text}`;
      s.halt = { type: 'session.status_idle', stop_reason: { type: 'end_turn' } };
    }
    s.status = 'running';
    s.runden = steuerung.agentRunden;
  };
  const agentStand = (s) => {
    if (s.status === 'running' && --s.runden <= 0) {
      if (s.text) { evt(s, { type: 'agent.message', content: [{ type: 'text', text: s.text }] }); s.text = null; }
      evt(s, s.halt);
      s.status = 'idle';
      s.kosten += 7;
    }
  };
  const neueSitzung = (body) => {
    const id = `sesn_test${++agentNr}`;
    const s = { id, status: 'idle', ereignisse: [], body, kosten: 0, runden: 0, erstellt: new Date().toISOString() };
    agenten.sitzungen.set(id, s);
    for (const e of body.initial_events || []) {
      evt(s, e);
      if (e.type === 'user.message') agentArbeitet(s, e.content.map((b) => b.text).join(''));
    }
    return s;
  };
  const sitzungJson = (s) => ({ id: s.id, type: 'session', status: s.status, metadata: s.body.metadata ?? {}, created_at: s.erstellt, usage: { list_cost: { amount: String(s.kosten), currency: 'USD' } } });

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
      // Einfache Tabellen für die Agenten: Filter eq., Einfügen (auch mehrere,
      // on_conflict ignorieren/zusammenführen), Ändern, Löschen
      const tabelle = {
        '/rest/v1/fragmal_aufgaben': ['aufgaben', ['sitzung']], '/rest/v1/fragmal_plaene': ['plaene', ['id']],
        '/rest/v1/fragmal_einstellung': ['einstellung', ['schluessel']], '/rest/v1/fragmal_starts': ['starts', ['nutzer', 'kennung']],
      }[url.pathname];
      if (tabelle) {
        const [name, schluessel] = tabelle;
        if (steuerung.kaputt[name]) { json(steuerung.kaputt[name], { message: 'Probe' }); return; }
        const zeilen = tabellen[name];
        const filter = [...url.searchParams].filter(([k, v]) => !['select', 'order', 'limit', 'on_conflict'].includes(k) && (v.startsWith('eq.') || v === 'is.null'));
        const passt = (z) => filter.every(([k, v]) => (v === 'is.null' ? z[k] == null : String(z[k]) === v.slice(3)));
        if (req.method === 'GET') {
          let liste = zeilen.filter(passt);
          if ((url.searchParams.get('order') || '').startsWith('erstellt.desc')) liste = [...liste].reverse();
          json(200, liste);
          return;
        }
        if (req.method === 'POST') {
          const prefer = req.headers.prefer || '';
          const neu = [];
          for (const d of [].concat(daten)) {
            const da = zeilen.find((z) => schluessel.every((k) => z[k] === d[k]));
            if (da) {
              if (prefer.includes('merge-duplicates')) Object.assign(da, d);
              else if (!prefer.includes('ignore-duplicates')) { json(409, { message: 'doppelt' }); return; }
              continue;
            }
            neu.push(name === 'starts' ? { versuch: new Date().toISOString(), sitzung: null, ...d }
              : { erstellt: new Date().toISOString(), status: 'laeuft', kosten_usd: 0, archiviert: false, plan: null, titel: '', ...d });
            zeilen.push(neu.at(-1));
          }
          if (prefer.includes('return=representation')) { json(201, neu); return; }
          res.writeHead(201);
          res.end();
          return;
        }
        if (req.method === 'PATCH') {
          const treffer = zeilen.filter(passt);
          for (const z of treffer) Object.assign(z, daten);
          json(200, treffer);
          return;
        }
        if (req.method === 'DELETE') {
          for (const z of zeilen.filter(passt)) zeilen.splice(zeilen.indexOf(z), 1);
          json(200, []);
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
        // Eine Zeile (die Datenbank setzt die Zeit) oder mehrere mit eigener Zeit (Nachtrag ohne Netz, Fassung 23)
        for (const z of Array.isArray(daten) ? daten : [daten]) nutzung.push({ ...z, zeit: z.zeit || new Date().toISOString() });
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

    // Managed Agents (Beta)
    if (/^\/v1\/(environments|agents|sessions|deployments|deployment_runs)/.test(url.pathname) ||
        (url.pathname === '/v1/files' && req.method === 'GET') || /^\/v1\/files\/file_ausgabe/.test(url.pathname)) {
      const body = roh ? JSON.parse(roh) : {};
      const p = url.pathname;
      if (p === '/v1/environments' && req.method === 'POST') {
        const u = { id: `env_test${agenten.umgebungen.length + 1}`, ...body };
        agenten.umgebungen.push(u);
        json(200, u);
        return;
      }
      if (p === '/v1/agents' && req.method === 'POST') {
        const a = { id: `agent_test${agenten.agenten.length + 1}`, version: 1, ...body };
        agenten.agenten.push(a);
        json(200, a);
        return;
      }
      const agentPfad = p.match(/^\/v1\/agents\/(agent_\w+)(\/archive)?$/);
      if (agentPfad) {
        const a = agenten.agenten.find((x) => x.id === agentPfad[1]);
        if (!a) { json(404, { type: 'error', error: { type: 'not_found_error', message: 'nicht da' } }); return; }
        if (agentPfad[2]) a.archiviert = true;
        else if (req.method === 'POST') Object.assign(a, body, { version: a.version + 1 });
        json(200, a);
        return;
      }
      if (p === '/v1/sessions' && req.method === 'POST') {
        const wie = steuerung.sitzungen.shift() ?? {};
        if (wie.trotzdem) neueSitzung(body);
        if (wie.status) { json(wie.status, { type: 'error', error: { type: 'fehler', message: `Probe ${wie.status}` } }); return; }
        if (wie.warten) await new Promise((r) => setTimeout(r, wie.warten));
        const s = neueSitzung(body);
        if (wie.verloren) {
          // Erst nach dem Anfang der Antwort abbrechen: Käme gar nichts, schickte Denos fetch die Anfrage selbst noch einmal
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.write('{"id":');
          setTimeout(() => req.socket.destroy(), 20);
          return;
        }
        json(200, sitzungJson(s));
        return;
      }
      if (p === '/v1/sessions' && req.method === 'GET') {
        if (steuerung.ohneListe) { json(steuerung.ohneListe, { type: 'error', error: { type: 'api_error', message: 'Probe' } }); return; }
        const ab = Date.parse(url.searchParams.get('created_at[gte]') ?? 0);
        // Neueste zuerst, wie die echte API; zwei je Seite, damit auch das Blättern vorkommt
        const alle = [...agenten.sitzungen.values()].filter((s) => Date.parse(s.erstellt) >= ab).reverse();
        const von = Number(url.searchParams.get('page') ?? 0);
        json(200, { data: alle.slice(von, von + 2).map(sitzungJson), next_page: von + 2 < alle.length ? String(von + 2) : null, prev_page: null });
        return;
      }
      const sp = p.match(/^\/v1\/sessions\/(sesn_\w+)(\/events)?$/);
      if (sp) {
        const s = agenten.sitzungen.get(sp[1]);
        if (!s) { json(404, { type: 'error', error: { type: 'not_found_error', message: 'nicht da' } }); return; }
        if (!sp[2]) { agentStand(s); json(200, sitzungJson(s)); return; }
        if (req.method === 'GET') { json(200, { data: s.ereignisse, has_more: false, first_id: null, last_id: null }); return; }
        for (const e of body.events) {
          agenten.gesendet.push({ sitzung: s.id, ...e });
          evt(s, e);
          if (e.type === 'user.message') agentArbeitet(s, e.content.map((b) => b.text).join(''));
          if (e.type === 'user.interrupt') { s.text = null; evt(s, { type: 'session.status_idle', stop_reason: { type: 'end_turn' } }); s.status = 'idle'; }
          if (e.type === 'user.tool_confirmation') {
            if (e.result === 'allow') {
              evt(s, { type: 'agent.tool_result', tool_use_id: e.tool_use_id, content: [{ type: 'text', text: 'gelöscht' }] });
              s.text = 'Alte Dateien gelöscht.';
            } else {
              s.text = 'Gut, dann lasse ich das.';
            }
            s.halt = { type: 'session.status_idle', stop_reason: { type: 'end_turn' } };
            s.status = 'running';
            s.runden = steuerung.agentRunden;
            evt(s, { type: 'session.status_running' });
          }
        }
        json(200, { data: [] });
        return;
      }
      if (p === '/v1/files' && req.method === 'GET') {
        const s = agenten.sitzungen.get(url.searchParams.get('scope_id'));
        json(200, { data: s?.datei ? [{ id: `file_ausgabe${s.id.slice(9)}`, filename: 'ergebnis.md', size_bytes: 12, mime_type: 'text/markdown', downloadable: true }] : [], has_more: false });
        return;
      }
      if (/^\/v1\/files\/file_ausgabe\d+\/content$/.test(p)) {
        res.writeHead(200, { 'Content-Type': 'text/markdown' });
        res.end('# Ergebnis\n');
        return;
      }
      if (p === '/v1/deployments' && req.method === 'POST') {
        const id = `depl_test${agenten.plaene.size + 1}`;
        // Wie die echte API: nur ein Agent als ID oder fest mit Version
        if (typeof body.agent === 'object' && body.agent?.type !== 'agent') {
          json(400, { type: 'error', error: { type: 'invalid_request_error', message: `agent.type: "${body.agent?.type}" is not a valid value` } });
          return;
        }
        const d = { id, status: 'active', paused_reason: null, ...body, schedule: { ...body.schedule, last_run_at: null, upcoming_runs_at: ['2026-12-28T06:00:00Z'] } };
        agenten.plaene.set(id, d);
        json(200, d);
        return;
      }
      const dp = p.match(/^\/v1\/deployments\/(depl_\w+)(\/(pause|unpause|run|archive))?$/);
      if (dp) {
        const d = agenten.plaene.get(dp[1]);
        if (!d) { json(404, { type: 'error', error: { type: 'not_found_error', message: 'nicht da' } }); return; }
        if (dp[3] === 'pause') d.paused_reason = { type: 'manual' };
        if (dp[3] === 'unpause') d.paused_reason = null;
        if (dp[3] === 'archive') d.status = 'archived';
        if (dp[3] === 'run') {
          const s = neueSitzung(d);
          const lauf = { id: `drun_test${agenten.laeufe.length + 1}`, deployment_id: d.id, session_id: s.id, created_at: new Date().toISOString() };
          agenten.laeufe.push(lauf);
          json(200, lauf);
          return;
        }
        json(200, d);
        return;
      }
      if (p === '/v1/deployment_runs' && req.method === 'GET') {
        json(200, { data: agenten.laeufe.filter((l) => l.deployment_id === url.searchParams.get('deployment_id')), has_more: false });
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
    tabellen,
    agenten,
    netz,
    netzAbrufe,
    schliessen: () => new Promise((r) => { server.closeAllConnections(); server.close(r); }),
  };
}
