/*
 * Prüft die Funktion amy-chat direkt, ohne Browser: Wer darf fragen, was
 * geht an die API, was kommt zurück.
 */

import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { NUTZER, starteAttrappe } from './attrappe.mjs';
import { starteFunktion } from './umgebung.mjs';
import { zerlegeSSE } from '../js/api.js';

const AMY = NUTZER['amy@test.de'].id;
const GAST = NUTZER['gast@test.de'].id;
const URSPRUNG = 'https://finanzdienste.github.io';

let attrappe;
let funktion;
let ohneSchluessel;

before(async () => {
  attrappe = await starteAttrappe();
  [funktion, ohneSchluessel] = await Promise.all([
    starteFunktion({ attrappe: attrappe.url, erlaubt: [AMY], urspruenge: [URSPRUNG] }),
    starteFunktion({ attrappe: attrappe.url, schluessel: '', erlaubt: [AMY], urspruenge: [URSPRUNG] }),
  ]);
});

after(async () => {
  await Promise.all([funktion?.schliessen(), ohneSchluessel?.schliessen()]);
  await attrappe?.schliessen();
});

function post(ziel, { token, koerper, herkunft = URSPRUNG } = {}) {
  return fetch(ziel, {
    method: 'POST',
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      'Content-Type': 'application/json',
      Origin: herkunft,
    },
    body: typeof koerper === 'string' ? koerper : JSON.stringify(koerper ?? {}),
  });
}

const frageAn = (text) => ({ kontext: { datum: 'Dienstag, 10. November 2026', ueberMich: 'Ich heiße Amy.' }, nachrichten: [{ role: 'user', content: text }] });

async function ereignisse(antwort) {
  return zerlegeSSE(await antwort.text()).ereignisse;
}

test('Vorabfrage des Browsers (CORS)', async () => {
  const antwort = await fetch(funktion.url, {
    method: 'OPTIONS',
    headers: { Origin: URSPRUNG, 'Access-Control-Request-Method': 'POST' },
  });
  assert.equal(antwort.status, 204);
  assert.equal(antwort.headers.get('access-control-allow-origin'), URSPRUNG);
  assert.match(antwort.headers.get('access-control-allow-headers'), /authorization/);
});

test('fremde Adresse bekommt keine CORS-Freigabe', async () => {
  const antwort = await fetch(funktion.url, { method: 'OPTIONS', headers: { Origin: 'https://boese.example' } });
  assert.equal(antwort.headers.get('access-control-allow-origin'), URSPRUNG);
});

test('ohne Anmeldung: 401', async () => {
  const antwort = await post(funktion.url, { koerper: frageAn('Hallo') });
  assert.equal(antwort.status, 401);
  assert.equal((await antwort.json()).fehler, 'Bitte zuerst anmelden.');
});

test('mit gefälschtem Token: 401', async () => {
  const antwort = await post(funktion.url, { token: 'tok-erfunden', koerper: frageAn('Hallo') });
  assert.equal(antwort.status, 401);
});

test('angemeldet, aber nicht freigeschaltet: 403, und die API wird nicht gefragt', async () => {
  const vorher = attrappe.anfragen.length;
  const antwort = await post(funktion.url, { token: `tok-${GAST}`, koerper: frageAn('Hallo') });
  assert.equal(antwort.status, 403);
  assert.match((await antwort.json()).fehler, /nicht freigeschaltet/);
  assert.equal(attrappe.anfragen.length, vorher);
});

test('ohne API-Schlüssel: verständliche Meldung', async () => {
  const antwort = await post(ohneSchluessel.url, { token: `tok-${AMY}`, koerper: frageAn('Hallo') });
  assert.equal(antwort.status, 500);
  assert.match((await antwort.json()).fehler, /ANTHROPIC_API_KEY/);
});

test('ungültige Anfragen: 400', async () => {
  const kaputt = await post(funktion.url, { token: `tok-${AMY}`, koerper: '{kein json' });
  assert.equal(kaputt.status, 400);
  const leer = await post(funktion.url, { token: `tok-${AMY}`, koerper: { nachrichten: [] } });
  assert.equal(leer.status, 400);
  const endetMitAntwort = await post(funktion.url, {
    token: `tok-${AMY}`,
    koerper: { nachrichten: [{ role: 'user', content: 'a' }, { role: 'assistant', content: 'b' }] },
  });
  assert.equal(endetMitAntwort.status, 400);
  const falscheRolle = await post(funktion.url, {
    token: `tok-${AMY}`,
    koerper: { nachrichten: [{ role: 'system', content: 'a' }] },
  });
  assert.equal(falscheRolle.status, 400);
});

test('Modell und Aufwand aus dem Gespräch: kein Advisor mehr, weitere Modelle ohne Ultracode, Unbekanntes fällt auf die Vorgabe', async () => {
  const mit = (kontext) => post(funktion.url, { token: `tok-${AMY}`, koerper: { kontext, nachrichten: [{ role: 'user', content: 'Hallo' }] } });
  // „Sehr hoch“ und „Maximal“ laufen im Hintergrund (eigener Test unten)
  await ereignisse(await mit({ datum: 'x', modell: 'claude-fable-5-2', aufwand: 'high' }));
  const fable = attrappe.anfragen.at(-1).koerper;
  assert.equal(fable.model, 'claude-fable-5-2');
  assert.deepEqual(fable.output_config, { effort: 'high' });
  assert.deepEqual(fable.tools.map((t) => t.type ?? t.name), ['web_search_20260318', 'web_fetch_20260318', 'code_execution_20260521', 'erinnerung', 'artefakt']);
  assert.doesNotMatch(fable.system[0].text, /advisor/);
  assert.match(fable.system[0].text, /web_search/);
  assert.equal(fable.fallbacks, 'default');

  await ereignisse(await mit({ datum: 'x', modell: 'claude-gibt-es-nicht', aufwand: 'riesig' }));
  const vorgabe = attrappe.anfragen.at(-1).koerper;
  assert.equal(vorgabe.model, 'claude-opus-5-5');
  assert.deepEqual(vorgabe.output_config, { effort: 'medium' });
  assert.ok(!vorgabe.tools.some((t) => t.type === 'advisor_20260301'));
  assert.doesNotMatch(vorgabe.system[0].text, /advisor/);
  // Weitere Modelle: Opus 5 ohne Ultracode, auch wenn es angeschaltet ist
  await ereignisse(await mit({ datum: 'x', modell: 'claude-opus-5', ultracode: true }));
  const alt = attrappe.anfragen.at(-1).koerper;
  assert.equal(alt.model, 'claude-opus-5');
  assert.ok(!alt.tools.some((t) => t.name === 'helfer'));
  assert.doesNotMatch(alt.system[0].text, /Ultracode/);
  for (const m of ['claude-sonnet-5', 'claude-opus-4-8']) {
    await ereignisse(await mit({ datum: 'x', modell: m }));
    assert.equal(attrappe.anfragen.at(-1).koerper.model, m);
  }

  // Der alte Name „Opus allein“ ist Opus 5.5; Sonnet und Haiku ohne Advisor
  await ereignisse(await mit({ datum: 'x', modell: 'claude-opus-5-5-allein', aufwand: 'high' }));
  const allein = attrappe.anfragen.at(-1).koerper;
  assert.equal(allein.model, 'claude-opus-5-5');
  assert.deepEqual(allein.tools.map((t) => t.name), ['web_search', 'web_fetch', 'code_execution', 'erinnerung', 'artefakt']);
  assert.doesNotMatch(allein.system[0].text, /advisor/);
  await ereignisse(await mit({ datum: 'x', modell: 'claude-sonnet-5-5', aufwand: 'low' }));
  const sonnet = attrappe.anfragen.at(-1).koerper;
  assert.equal(sonnet.model, 'claude-sonnet-5-5');
  assert.equal(sonnet.tools[0].name, 'web_search');
  assert.deepEqual(sonnet.output_config, { effort: 'low' });
  await ereignisse(await mit({ datum: 'x', modell: 'claude-haiku-5-5' }));
  const haiku = attrappe.anfragen.at(-1).koerper;
  assert.equal(haiku.model, 'claude-haiku-5-5');
  // Haiku kennt nur die einfachen Web-Werkzeuge
  assert.deepEqual(haiku.tools.map((t) => t.type ?? t.name), ['web_search_20250305', 'web_fetch_20250910', 'code_execution_20260521', 'erinnerung', 'artefakt']);
  // Websuche aus: keine Werkzeuge, und der Systemtext sagt, dass es kein Internet gibt
  await ereignisse(await mit({ datum: 'x', modell: 'claude-fable-5-2', websuche: false, gedaechtnisAn: false }));
  const ohne = attrappe.anfragen.at(-1).koerper;
  assert.deepEqual(ohne.tools.map((t) => t.name), ['code_execution', 'artefakt']);
  assert.doesNotMatch(ohne.system[0].text, /erinnerung/);
  assert.match(ohne.system[0].text, /keinen Zugang zum Internet/);

  // Ältere Gespräche ohne Wahl: genau wie bisher, derselbe Systemtext
  await ereignisse(await mit({ datum: 'x' }));
  assert.equal(attrappe.anfragen.at(-1).koerper.system[0].text, vorgabe.system[0].text);
});

test('eine Frage: was an die API geht und was zurückkommt', async () => {
  const antwort = await post(funktion.url, { token: `tok-${AMY}`, koerper: frageAn('Wie spät ist es?') });
  assert.equal(antwort.status, 200);
  assert.match(antwort.headers.get('content-type'), /text\/event-stream/);
  assert.equal(antwort.headers.get('access-control-allow-origin'), URSPRUNG);

  const liste = await ereignisse(antwort);
  assert.equal(liste[0].t, 'denkt');
  const text = liste.filter((e) => e.t === 'text').map((e) => e.d).join('');
  assert.match(text, /Du hast gefragt: Wie spät ist es\?/);
  const fertig = liste.at(-1);
  assert.equal(fertig.t, 'fertig');
  assert.equal(fertig.stop, 'end_turn');
  assert.deepEqual(fertig.inhalt[0], { type: 'thinking', thinking: '', signature: fertig.inhalt[0].signature });
  assert.match(fertig.inhalt[0].signature, /^sig-\d+$/);
  assert.equal(fertig.inhalt[1].type, 'text');
  assert.equal(fertig.inhalt[1].text, text);
  assert.equal(fertig.nutzung.output_tokens, 500);

  const gesendet = attrappe.anfragen.at(-1);
  assert.equal(gesendet.schluessel, 'test-schluessel');
  const betas = gesendet.koepfe['anthropic-beta'];
  assert.match(betas, /server-side-fallback-2026-07-01/);
  assert.match(betas, /thinking-binding-controls-2026-08-01/);
  assert.match(betas, /advisor-tool-2026-03-01/);
  const k = gesendet.koerper;
  assert.deepEqual(k.tools.slice(0, 2), [{ type: 'web_search_20260318', name: 'web_search' }, { type: 'web_fetch_20260318', name: 'web_fetch' }]);
  assert.deepEqual(k.tools[2], { type: 'code_execution_20260521', name: 'code_execution' });
  assert.deepEqual(k.tools.slice(3).map((t) => [t.name, t.strict]), [['erinnerung', true], ['artefakt', true]]);
  assert.match(k.system[0].text, /code_execution/);
  assert.equal(k.container, undefined);
  assert.equal(k.tool_choice, undefined);
  assert.doesNotMatch(k.system[0].text, /advisor/);
  assert.equal(k.model, 'claude-opus-5-5');
  assert.equal(k.stream, true);
  assert.equal(k.max_tokens, 64000);
  assert.deepEqual(k.thinking, { type: 'adaptive', display: 'summarized', block_binding: { prefix_mismatch_behavior: 'drop_block' } });
  assert.deepEqual(k.output_config, { effort: 'medium' });
  assert.equal(k.fallbacks, 'default');
  assert.deepEqual(k.cache_control, { type: 'ephemeral' });
  assert.equal(k.system.length, 1);
  assert.match(k.system[0].text, /Das Gespräch hat am Dienstag, 10\. November 2026 begonnen\./);
  assert.match(k.system[0].text, /<ueber_mich>\nIch heiße Amy\.\n<\/ueber_mich>/);
  assert.deepEqual(k.messages, [{ role: 'user', content: 'Wie spät ist es?' }]);
});

test('Advisor in älteren Gesprächen: Hinweis im Strom, Rat landet unverändert in der Antwort, Werkzeug bleibt', async () => {
  // Die Attrappe antwortet auf „Berater“ wie früher mit dem Advisor, auch ohne Werkzeug
  const antwort = await post(funktion.url, { token: `tok-${AMY}`, koerper: frageAn('Frag mal den Berater') });
  assert.ok(!attrappe.anfragen.at(-1).koerper.tools.some((t) => t.name === 'advisor'));
  const liste = await ereignisse(antwort);
  assert.ok(liste.some((e) => e.t === 'berater'));
  const fertig = liste.at(-1);
  assert.equal(fertig.t, 'fertig');
  assert.deepEqual(fertig.inhalt.map((b) => b.type), ['thinking', 'server_tool_use', 'advisor_tool_result', 'text']);
  assert.deepEqual(fertig.inhalt[2].content, { type: 'advisor_redacted_result', encrypted_content: fertig.inhalt[2].content.encrypted_content, stop_reason: 'end_turn' });
  assert.equal(fertig.nutzung.iterations.at(-1).type, 'advisor_message');
  // Steht der Advisor schon im Gespräch, geht sein Werkzeug weiter mit
  await ereignisse(await post(funktion.url, {
    token: `tok-${AMY}`,
    koerper: { kontext: {}, nachrichten: [{ role: 'user', content: 'Frag mal den Berater' }, { role: 'assistant', content: fertig.inhalt }, { role: 'user', content: 'Danke' }] },
  }));
  const k = attrappe.anfragen.at(-1).koerper;
  assert.equal(k.tools[0].type, 'advisor_20260301');
  assert.match(k.system[0].text, /Werkzeug advisor/);
});

test('pause_turn: die Funktion setzt fort und gibt eine Antwort zurück', async () => {
  const vorher = attrappe.anfragen.length;
  const antwort = await post(funktion.url, { token: `tok-${AMY}`, koerper: frageAn('Mit pause bitte') });
  const liste = await ereignisse(antwort);
  const fertig = liste.at(-1);
  assert.equal(fertig.t, 'fertig');
  assert.equal(fertig.stop, 'end_turn');
  assert.equal(attrappe.anfragen.length, vorher + 2);
  // Die zweite Anfrage hängt die angefangene Antwort unverändert an
  const zweite = attrappe.anfragen.at(-1).koerper;
  assert.equal(zweite.messages.length, 2);
  assert.equal(zweite.messages[1].role, 'assistant');
  assert.deepEqual(zweite.messages[1].content.map((b) => b.type), ['thinking', 'server_tool_use']);
  assert.deepEqual(zweite.system, attrappe.anfragen.at(-2).koerper.system);
  assert.deepEqual(zweite.tools, attrappe.anfragen.at(-2).koerper.tools);
  // Zurück an die App geht alles in einem Stück, zwei Nutzungen
  assert.deepEqual(fertig.inhalt.map((b) => b.type), ['thinking', 'server_tool_use', 'advisor_tool_result', 'text']);
  assert.equal(fertig.inhalt[2].tool_use_id, fertig.inhalt[1].id);
  assert.ok(Array.isArray(fertig.nutzung) && fertig.nutzung.length === 2);
});

test('Herzschlag: In einer stillen Phase kommen Lebenszeichen', async () => {
  const mitHerz = await starteFunktion({ attrappe: attrappe.url, erlaubt: [AMY], urspruenge: [URSPRUNG], herzschlag: 200 });
  try {
    const antwort = await post(mitHerz.url, { token: `tok-${AMY}`, koerper: frageAn('Bitte still nachdenken') });
    const roh = await antwort.text();
    const herzschlaege = (roh.match(/^: ping$/gm) || []).length;
    assert.ok(herzschlaege >= 4, `nur ${herzschlaege} Lebenszeichen in 1,5 s Stille`);
    assert.equal(zerlegeSSE(roh).ereignisse.at(-1).t, 'fertig');
  } finally {
    await mitHerz.schliessen();
  }
});

test('API-Schlüssel abgelehnt: Fehler im Strom', async () => {
  const falsch = await starteFunktion({ attrappe: attrappe.url, schluessel: 'falsch', erlaubt: [AMY], urspruenge: [URSPRUNG] });
  try {
    const antwort = await post(falsch.url, { token: `tok-${AMY}`, koerper: frageAn('Hallo') });
    assert.equal(antwort.status, 200);
    const liste = await ereignisse(antwort);
    assert.deepEqual(liste.at(-1), { t: 'fehler', text: 'Der API-Schlüssel wird nicht angenommen. Bitte in Supabase prüfen.' });
  } finally {
    await falsch.schliessen();
  }
});

test('Verbrauch: jede Antwort wird mit ihren Kosten gemerkt, ohne Inhalt, und in Prozent zusammengezählt', async () => {
  const vorher = attrappe.kosten.length;
  await ereignisse(await post(funktion.url, { token: `tok-${AMY}`, koerper: frageAn('Was kostet das?') }));
  for (let i = 0; i < 40 && attrappe.kosten.length === vorher; i++) await new Promise((r) => setTimeout(r, 25));
  const zeile = attrappe.kosten.at(-1);
  assert.equal(attrappe.kosten.length, vorher + 1);
  assert.deepEqual(Object.keys(zeile).sort(), ['modell', 'nutzer', 'usd', 'zeit']);
  assert.equal(zeile.nutzer, AMY);
  assert.equal(zeile.modell, 'claude-opus-5-5');
  assert.ok(zeile.usd > 0);

  const antwort = await post(funktion.url, { token: `tok-${AMY}`, koerper: { art: 'verbrauch' } });
  const daten = await antwort.json();
  const summe = attrappe.kosten.reduce((s, k) => s + Number(k.usd), 0);
  assert.equal(daten.verfuegbar, true);
  assert.ok(Math.abs(daten.usd - summe) < 1e-9);
  assert.ok(Math.abs(daten.apps.fragmal - summe) < 1e-9);
  assert.equal(daten.guthaben, 100);
  assert.equal(daten.prozent, Math.round(summe * 10) / 10);
  const jetzt = new Date();
  assert.equal(daten.seit, new Date(Date.UTC(jetzt.getUTCFullYear(), jetzt.getUTCMonth(), 1)).toISOString().slice(0, 10));

  const fremd = await post(funktion.url, { token: `tok-${GAST}`, koerper: { art: 'verbrauch' } });
  assert.equal(fremd.status, 403);

  const ohne = await starteFunktion({ attrappe: attrappe.url, geheim: '', erlaubt: [AMY], urspruenge: [URSPRUNG] });
  try {
    assert.deepEqual(await (await post(ohne.url, { token: `tok-${AMY}`, koerper: { art: 'verbrauch' } })).json(), { verfuegbar: false });
  } finally {
    await ohne.schliessen();
  }
});

test('Nutzung: Öffnen und Fragen werden mit Uhrzeit gemerkt, nur Zeit, Nutzer und Art (17.12.2026)', async () => {
  const vorher = attrappe.nutzung.length;
  await post(funktion.url, { token: `tok-${AMY}`, koerper: { art: 'verbrauch' } });
  await ereignisse(await post(funktion.url, { token: `tok-${AMY}`, koerper: frageAn('Wann bin ich hier?') }));
  await post(funktion.url, { token: `tok-${AMY}`, koerper: { art: 'gedaechtnis' } });
  const neu = attrappe.nutzung.slice(vorher);
  assert.deepEqual(neu.map((z) => z.art), ['offen', 'frage'], 'Guthaben = geöffnet, Gespräch = Frage, Gedächtnis zählt nicht');
  for (const z of neu) {
    assert.deepEqual(Object.keys(z).sort(), ['art', 'nutzer', 'zeit'], 'kein Text, kein Modell');
    assert.equal(z.nutzer, AMY);
  }

  // Wer nicht angemeldet oder nicht freigeschaltet ist, hinterlässt nichts
  const danach = attrappe.nutzung.length;
  await post(funktion.url, { token: `tok-${GAST}`, koerper: { art: 'verbrauch' } });
  await post(funktion.url, { koerper: { art: 'verbrauch' } });
  await post(funktion.url, { token: 'tok-gefaelscht', koerper: frageAn('Hallo') });
  assert.equal(attrappe.nutzung.length, danach);

  // Ohne geheimen Schlüssel: nichts gemerkt, die App geht trotzdem
  const ohne = await starteFunktion({ attrappe: attrappe.url, geheim: '', erlaubt: [AMY], urspruenge: [URSPRUNG] });
  try {
    const antwort = await post(ohne.url, { token: `tok-${AMY}`, koerper: { art: 'verbrauch' } });
    assert.equal(antwort.status, 200);
    assert.equal(attrappe.nutzung.length, danach);
  } finally {
    await ohne.schliessen();
  }
});

test('Nutzung: Zeiten ohne Netz kommen als Nachtrag an – nur gültige, nur 30 Tage zurück (Fassung 23, 29.12.2026)', async () => {
  // Tobi: „Eigentlich hat sie die app eben benutzt“ – die App merkt sich ohne Netz, wann sie offen war
  const vor = (ms) => new Date(Date.now() - ms).toISOString();
  const stunden = vor(3 * 3_600_000);
  const tage = vor(2 * 86_400_000);
  const vorher = attrappe.nutzung.length;
  const antwort = await post(funktion.url, {
    token: `tok-${AMY}`,
    koerper: { art: 'verbrauch', nachtrag: [stunden, tage, stunden, vor(40 * 86_400_000), vor(-3_600_000), 'kaputt', 42, '2026-12-01 10:00', null] },
  });
  assert.equal(antwort.status, 200);
  assert.equal((await antwort.json()).nachgetragen, 2, 'die Antwort bestätigt, wie viele gespeichert sind');
  const neu = attrappe.nutzung.slice(vorher);
  assert.deepEqual(neu.map((z) => z.art), ['offen', 'offen', 'offen'], 'jetzt und die zwei gültigen Zeiten, jede einmal');
  assert.deepEqual(neu.slice(1).map((z) => z.zeit).sort(), [stunden, tage].sort(), 'mit ihrer eigenen Zeit; zu alt, Zukunft und Kaputtes nicht');
  for (const z of neu) {
    assert.deepEqual(Object.keys(z).sort(), ['art', 'nutzer', 'zeit'], 'kein Text');
    assert.equal(z.nutzer, AMY);
  }

  // Höchstens 50 auf einmal
  const viele = Array.from({ length: 80 }, (_, i) => vor((i + 1) * 60_000));
  const davor = attrappe.nutzung.length;
  await post(funktion.url, { token: `tok-${AMY}`, koerper: { art: 'verbrauch', nachtrag: viele } });
  assert.equal(attrappe.nutzung.length - davor, 51);

  // Kein Feld, kein Feld mit Unsinn: nur das Öffnen selbst, und keine Bestätigung
  const danach = attrappe.nutzung.length;
  const unsinn = await (await post(funktion.url, { token: `tok-${AMY}`, koerper: { art: 'verbrauch', nachtrag: 'gestern' } })).json();
  assert.equal(attrappe.nutzung.length, danach + 1);
  assert.ok(!('nachgetragen' in unsinn));
  assert.ok(!('nachgetragen' in await (await post(funktion.url, { token: `tok-${AMY}`, koerper: { art: 'verbrauch' } })).json()));
  // Nur Ungültiges: nichts gespeichert, aber bestätigt – die App soll es nicht ewig wieder schicken
  const alt = await (await post(funktion.url, { token: `tok-${AMY}`, koerper: { art: 'verbrauch', nachtrag: [vor(40 * 86_400_000)] } })).json();
  assert.equal(alt.nachgetragen, 0);
  assert.equal(attrappe.nutzung.length, danach + 3);
  // Wer nicht freigeschaltet ist, trägt auch nichts nach
  await post(funktion.url, { token: `tok-${GAST}`, koerper: { art: 'verbrauch', nachtrag: [stunden] } });
  assert.equal(attrappe.nutzung.length, danach + 3);

  // Ohne geheimen Schlüssel lässt sich nichts speichern: keine Bestätigung, die App behält die Zeiten
  const ohne = await starteFunktion({ attrappe: attrappe.url, geheim: '', erlaubt: [AMY], urspruenge: [URSPRUNG] });
  try {
    const antwortOhne = await (await post(ohne.url, { token: `tok-${AMY}`, koerper: { art: 'verbrauch', nachtrag: [stunden] } })).json();
    assert.ok(!('nachgetragen' in antwortOhne));
    assert.equal(attrappe.nutzung.length, danach + 3);
  } finally {
    await ohne.schliessen();
  }
});

test('Gedächtnis: Claude merkt sich etwas (eigenes Werkzeug), die Funktion fragt weiter und gibt alle Nachrichten zurück', async () => {
  const vorher = attrappe.anfragen.length;
  const liste = await ereignisse(await post(funktion.url, { token: `tok-${AMY}`, koerper: frageAn('Merk dir, ich trinke lieber Tee als Kaffee') }));
  const fertig = liste.at(-1);
  assert.equal(fertig.t, 'fertig');
  assert.ok(liste.some((e) => e.t === 'gemerkt' && e.text === 'ich trinke lieber Tee als Kaffee'));
  assert.deepEqual(fertig.nachrichten.map((n) => n.role), ['assistant', 'user', 'assistant']);
  assert.equal(fertig.nachrichten[0].content.find((b) => b.type === 'tool_use').name, 'erinnerung');
  assert.deepEqual(fertig.nachrichten[1].content.map((b) => [b.type, b.content]), [['tool_result', 'Gemerkt.']]);
  assert.deepEqual(fertig.inhalt, fertig.nachrichten[2].content);
  // Zwei Anfragen an die API: die zweite mit dem Ergebnis des Werkzeugs
  assert.equal(attrappe.anfragen.length, vorher + 2);
  assert.equal(attrappe.anfragen.at(-1).koerper.messages.at(-1).content[0].type, 'tool_result');
  // Beide Teile werden zusammen gezählt
  assert.equal(fertig.nutzung.length, 2);

  // Abrufen, einzeln vergessen
  const r1 = await (await post(funktion.url, { token: `tok-${AMY}`, koerper: { art: 'gedaechtnis' } })).json();
  const meine = r1.erinnerungen.find((e) => e.text === 'ich trinke lieber Tee als Kaffee');
  assert.ok(meine);
  const r2 = await (await post(funktion.url, { token: `tok-${AMY}`, koerper: { art: 'gedaechtnis-vergessen', id: meine.id } })).json();
  assert.equal(r2.erinnerungen.some((e) => e.id === meine.id), false);
  // Fremde Konten kommen nicht heran
  assert.equal((await post(funktion.url, { token: `tok-${GAST}`, koerper: { art: 'gedaechtnis' } })).status, 403);

  // Die Erinnerungen aus dem Kontext stehen im Systemtext eines neuen Gesprächs
  await ereignisse(await post(funktion.url, { token: `tok-${AMY}`, koerper: { kontext: { gedaechtnis: ['Heißt Amy', 'Mag Tee'] }, nachrichten: [{ role: 'user', content: 'Hallo' }] } }));
  assert.match(attrappe.anfragen.at(-1).koerper.system[0].text, /<erinnerungen>\n- Heißt Amy\n- Mag Tee\n<\/erinnerungen>/);
});

test('Artefakt und Projekt: Werkzeug artefakt wird bestätigt, Projektanweisungen im Systemtext', async () => {
  const liste = await ereignisse(await post(funktion.url, {
    token: `tok-${AMY}`,
    koerper: { kontext: { projekt: { name: 'Wohnung', anweisungen: 'Immer höflich, aber bestimmt.' } }, nachrichten: [{ role: 'user', content: 'Schreib einen Brief' }] },
  }));
  assert.ok(liste.some((e) => e.t === 'artefakt'));
  const fertig = liste.at(-1);
  const aufruf = fertig.nachrichten[0].content.find((b) => b.type === 'tool_use');
  assert.equal(aufruf.name, 'artefakt');
  assert.equal(aufruf.input.art, 'dokument');
  assert.equal(fertig.nachrichten[1].content[0].content, 'Das Artefakt wird angezeigt.');
  const system = attrappe.anfragen.at(-1).koerper.system[0].text;
  assert.match(system, /Projekt „Wohnung“/);
  assert.match(system, /<projekt_anweisungen>\nImmer höflich, aber bestimmt\.\n<\/projekt_anweisungen>/);
});

test('Ultracode: Claude verteilt auf Helfer, die gleichzeitig arbeiten, und bekommt ihre Ergebnisse', async () => {
  const vorher = attrappe.anfragen.length;
  // Ohne Ultracode gibt es das Werkzeug nicht
  await ereignisse(await post(funktion.url, { token: `tok-${AMY}`, koerper: frageAn('Hallo') }));
  assert.equal(attrappe.anfragen.at(-1).koerper.tools.some((t) => t.name === 'helfer'), false);

  const liste = await ereignisse(await post(funktion.url, {
    token: `tok-${AMY}`,
    koerper: { kontext: { ultracode: true, websuche: false }, nachrichten: [{ role: 'user', content: 'Vergleiche Äpfel und Birnen' }] },
  }));
  const anfragen = attrappe.anfragen.slice(vorher + 1);
  const haupt = anfragen[0].koerper;
  assert.ok(haupt.tools.some((t) => t.name === 'helfer' && t.strict));
  assert.match(haupt.system[0].text, /Ultracode ist an/);
  assert.ok(liste.some((e) => e.t === 'helfer' && e.n === 2));
  assert.equal(liste.filter((e) => e.t === 'helfer-fertig').length, 2);
  // Zwei Helfer mit ihrem Auftrag, ohne Werkzeuge (Websuche aus), dann die Hauptanfrage mit den Ergebnissen
  const helfer = anfragen.filter((a) => /Helfer in einem Team/.test(a.koerper.system));
  assert.deepEqual(helfer.map((a) => a.koerper.messages[0].content).sort(), ['Teilauftrag Birnen: Was spricht für Birnen?', 'Teilauftrag Äpfel: Was spricht für Äpfel?'].sort());
  assert.ok(helfer.every((a) => !a.koerper.tools));
  const fertig = liste.at(-1);
  assert.equal(fertig.t, 'fertig');
  const ergebnis = fertig.nachrichten[1].content[0];
  assert.equal(ergebnis.type, 'tool_result');
  assert.match(ergebnis.content, /## Äpfel prüfen\n\nAntwort \d+:[\s\S]*Teilauftrag Äpfel[\s\S]*## Birnen prüfen/);
  // Die Kosten der Helfer zählen mit: Hauptanfrage zweimal, dazu zwei Helfer
  assert.equal(fertig.nutzung.length, 4);
});

test('Code ausführen: Datei hochladen, Code läuft, erzeugte Datei kommt mit, Umgebung wird wiederverwendet', async () => {
  // Hochladen: die Funktion reicht die Datei an die Files API weiter
  const hoch = await post(funktion.url, {
    token: `tok-${AMY}`,
    koerper: { art: 'datei-hochladen', name: 'ausgaben.csv', medienTyp: 'text/csv', daten: Buffer.from('monat,euro\nJan,120\n').toString('base64') },
  });
  assert.equal(hoch.status, 200);
  const { file_id: fileId } = await hoch.json();
  assert.match(fileId, /^file_hoch\d+$/);
  const datei = attrappe.hochgeladen.at(-1);
  assert.equal(datei.name, 'ausgaben.csv');
  assert.match(datei.inhalt, /monat,euro\r?\nJan,120/);
  // Ohne Anmeldung kein Hochladen
  assert.equal((await post(funktion.url, { koerper: { art: 'datei-hochladen', name: 'x.csv', daten: 'eA==' } })).status, 401);

  // Fragen mit der Datei; Code ausführen ist ausgeschaltet, geht wegen der Datei aber trotzdem mit
  const liste = await ereignisse(await post(funktion.url, {
    token: `tok-${AMY}`,
    koerper: {
      kontext: { code: false, websuche: false },
      container: 'container_alt1',
      nachrichten: [{ role: 'user', content: [{ type: 'container_upload', file_id: fileId, name: 'ausgaben.csv' }, { type: 'text', text: 'Rechne die Summe aus' }] }],
    },
  }));
  const k = attrappe.anfragen.at(-1).koerper;
  assert.ok(k.tools.some((t) => t.type === 'code_execution_20260521'));
  // Der Name geht nicht an die API
  assert.deepEqual(k.messages[0].content[0], { type: 'container_upload', file_id: fileId });
  assert.equal(k.container, 'container_alt1');
  assert.ok(liste.some((e) => e.t === 'rechnet'));
  const fertig = liste.at(-1);
  assert.equal(fertig.t, 'fertig');
  assert.equal(fertig.container, 'container_test1');
  assert.ok(Date.parse(fertig.containerBis) > Date.now());
  assert.equal(fertig.dateien.length, 1);
  assert.equal(fertig.dateien[0].file_id, 'file_bild1');
  assert.equal(fertig.dateien[0].name, 'diagramm.png');
  assert.equal(fertig.dateien[0].medienTyp, 'image/png');
  assert.equal(Buffer.from(fertig.dateien[0].daten, 'base64').subarray(1, 4).toString(), 'PNG');
  assert.ok(fertig.inhalt.some((b) => b.type === 'bash_code_execution_tool_result'));

  // Ohne Datei und ausgeschaltet: kein Code ausführen, keine Umgebung
  await ereignisse(await post(funktion.url, {
    token: `tok-${AMY}`,
    koerper: { kontext: { code: false }, container: 'container_alt1', nachrichten: [{ role: 'user', content: 'Hallo' }] },
  }));
  const k2 = attrappe.anfragen.at(-1).koerper;
  assert.equal(k2.tools.some((t) => t.name === 'code_execution'), false);
  assert.equal(k2.container, undefined);
  assert.doesNotMatch(k2.system[0].text, /code_execution/);
});

test('Abbruch durch die App bricht auch die Anfrage an die API ab', async () => {
  const ctrl = new AbortController();
  const antwort = await fetch(funktion.url, {
    method: 'POST',
    headers: { Authorization: `Bearer tok-${AMY}`, 'Content-Type': 'application/json', Origin: URSPRUNG },
    body: JSON.stringify(frageAn('bitte langsam')),
    signal: ctrl.signal,
  });
  const leser = antwort.body.getReader();
  let angekommen = '';
  while (!angekommen.includes('Wort5')) {
    const { value, done } = await leser.read();
    if (done) assert.fail(`Strom endete zu früh: ${angekommen}`);
    angekommen += new TextDecoder().decode(value);
  }
  ctrl.abort();
  const eintrag = attrappe.anfragen.at(-1);
  for (let i = 0; i < 50 && !eintrag.abgebrochen; i++) await new Promise((r) => setTimeout(r, 100));
  assert.equal(eintrag.abgebrochen, true);
  assert.equal(eintrag.fertig, false);
});

test('Alte App, viel Aufwand: gleich im Hintergrund als Stapel-Auftrag, die App fragt nach, Kosten halb und nur einmal (20.12.2026)', async () => {
  const vorher = attrappe.anfragen.length;
  const vorherKosten = attrappe.kosten.length;
  attrappe.steuerung.stapelRunden = 2;
  const hoch = (text, aufwand = 'xhigh', mehr = {}) => ({ kontext: { aufwand, modell: 'claude-fable-5-2', ultracode: true }, nachrichten: [{ role: 'user', content: text }], ...mehr });

  // Anlegen: sofort eine Nummer, kein Antwortstrom, keine normale Anfrage
  const r = await post(funktion.url, { token: `tok-${AMY}`, koerper: hoch('Fass mein Skript zusammen') });
  assert.equal(r.status, 200);
  const { hintergrund } = await r.json();
  assert.match(hintergrund, /^msgbatch_/);
  assert.equal(attrappe.anfragen.length, vorher);
  const s = attrappe.stapel.get(hintergrund);
  assert.equal(s.params.model, 'claude-fable-5-2');
  assert.deepEqual(s.params.output_config, { effort: 'xhigh' });
  assert.equal(s.params.stream, undefined);
  assert.equal(s.params.fallbacks, undefined);
  assert.deepEqual(s.params.cache_control, { type: 'ephemeral' });
  assert.equal(s.params.thinking.display, 'summarized');
  // Ultracode-Helfer gibt es im Hintergrund nicht
  assert.ok(!s.params.tools.some((t) => t.name === 'helfer'));
  assert.doesNotMatch(s.params.system[0].text, /Ultracode/);
  assert.doesNotMatch(String(s.koepfe['anthropic-beta']), /server-side-fallback/);
  assert.match(String(s.koepfe['anthropic-beta']), /message-batches/);

  const frageNach = (stapel, art = 'hintergrund') => post(funktion.url, { token: `tok-${AMY}`, koerper: { art, stapel } }).then((x) => x.json());
  assert.deepEqual(await frageNach(hintergrund), { status: 'laeuft' });
  const fertig = await frageNach(hintergrund);
  assert.equal(fertig.status, 'fertig');
  assert.equal(fertig.stop, 'end_turn');
  assert.equal(fertig.modell, 'claude-fable-5-2');
  assert.equal(fertig.rabatt, 0.5);
  assert.deepEqual(fertig.inhalt.map((b) => b.type), ['thinking', 'text']);
  assert.deepEqual(fertig.nachrichten, [{ role: 'assistant', content: fertig.inhalt }]);
  // Kosten halb: 1000 Eingabe + 1000 Ausgabe bei Fable = 0,048 $, davon die Hälfte
  const zeile = attrappe.kosten.at(-1);
  assert.equal(attrappe.kosten.length, vorherKosten + 1);
  assert.equal(zeile.stapel, hintergrund);
  assert.equal(zeile.usd, 0.024);
  // Nochmal nachfragen: dieselbe Antwort, aber nicht doppelt gezählt
  assert.equal((await frageNach(hintergrund)).status, 'fertig');
  assert.equal(attrappe.kosten.length, vorherKosten + 1);

  // Eigenes Werkzeug: die Funktion führt es aus, die App schickt weiter
  attrappe.steuerung.stapelRunden = 1;
  const w = await (await post(funktion.url, { token: `tok-${AMY}`, koerper: hoch('Merk dir, ich lerne für Anatomie', 'max') })).json();
  const weiter = await frageNach(w.hintergrund);
  assert.equal(weiter.status, 'weiter');
  assert.deepEqual(weiter.nachrichten.map((n) => n.role), ['assistant', 'user']);
  assert.deepEqual(weiter.nachrichten[1].content.map((b) => b.content), ['Gemerkt.']);
  assert.deepEqual(weiter.ereignisse, [{ t: 'gemerkt', text: 'ich lerne für Anatomie' }]);
  const gemerkt = () => attrappe.gedaechtnis.filter((e) => e.text === 'ich lerne für Anatomie').length;
  assert.equal(gemerkt(), 1);
  // Doppelt nachfragen merkt nichts doppelt
  assert.equal((await frageNach(w.hintergrund)).status, 'weiter');
  assert.equal(gemerkt(), 1);
  // Weiter mit dem Ergebnis: wieder ein Auftrag, darin das Werkzeugergebnis
  const w2 = await (await post(funktion.url, { token: `tok-${AMY}`, koerper: { ...hoch('x', 'max'), nachrichten: [{ role: 'user', content: 'Merk dir, ich lerne für Anatomie' }, ...weiter.nachrichten] } })).json();
  assert.equal(attrappe.stapel.get(w2.hintergrund).params.messages.at(-1).content[0].type, 'tool_result');
  assert.equal((await frageNach(w2.hintergrund)).status, 'fertig');

  // Pause: die App setzt mit der angefangenen Antwort fort (fortsetzen)
  const p = await (await post(funktion.url, { token: `tok-${AMY}`, koerper: hoch('Pause bitte') })).json();
  const pause = await frageNach(p.hintergrund);
  assert.equal(pause.status, 'weiter');
  assert.equal(pause.stop, 'pause_turn');
  const verlauf = [{ role: 'user', content: 'Pause bitte' }, ...pause.nachrichten];
  assert.equal((await post(funktion.url, { token: `tok-${AMY}`, koerper: { ...hoch('x'), nachrichten: verlauf } })).status, 400);
  const p2 = await (await post(funktion.url, { token: `tok-${AMY}`, koerper: { ...hoch('x'), nachrichten: verlauf, fortsetzen: true } })).json();
  assert.equal(attrappe.stapel.get(p2.hintergrund).params.messages.at(-1).role, 'assistant');

  // Abbrechen
  attrappe.steuerung.stapelRunden = 5;
  const a = await (await post(funktion.url, { token: `tok-${AMY}`, koerper: hoch('Lang') })).json();
  assert.equal((await frageNach(a.hintergrund, 'hintergrund-abbrechen')).status, 'abgebrochen');
  assert.deepEqual(await frageNach(a.hintergrund), { status: 'fehler', text: 'Abgebrochen.' });

  // Unbekannte oder kaputte Nummer, fremdes Konto
  assert.equal((await post(funktion.url, { token: `tok-${AMY}`, koerper: { art: 'hintergrund', stapel: '../x' } })).status, 400);
  assert.equal((await frageNach('msgbatch_gibtsnicht')).status, 'fehler');
  assert.equal((await post(funktion.url, { token: `tok-${GAST}`, koerper: { art: 'hintergrund', stapel: a.hintergrund } })).status, 403);

  // Mit „Hoch“ wie bisher live im Antwortstrom
  const live = await ereignisse(await post(funktion.url, { token: `tok-${AMY}`, koerper: hoch('Hallo', 'high') }));
  assert.equal(live.at(-1).t, 'fertig');
  attrappe.steuerung.stapelRunden = 1;
});

test('Protokoll: Ablauf einer Frage und Meldungen der App, ohne Inhalte (21.12.2026)', async () => {
  const vorher = attrappe.protokoll.length;
  const geheim = 'Mein geheimes Tagebuch';
  const antwort = await post(funktion.url, { token: `tok-${AMY}`, koerper: { ...frageAn(geheim), fassung: '19' } });
  await ereignisse(antwort);
  // Die Zeile „fertig“ wird nach dem Strom geschrieben
  for (let i = 0; i < 50 && !attrappe.protokoll.slice(vorher).some((z) => z.ereignis === 'fertig'); i++) await new Promise((r) => setTimeout(r, 50));
  const lauf = attrappe.protokoll.slice(vorher);
  assert.deepEqual(lauf.map((z) => z.ereignis), ['start', 'erstes-zeichen', 'fertig']);
  assert.equal(new Set(lauf.map((z) => z.lauf)).size, 1, 'ein Kennzeichen je Frage');
  for (const z of lauf) {
    assert.equal(z.nutzer, AMY);
    assert.equal(z.fassung, '19');
    assert.equal(z.modell, 'claude-opus-5-5');
    assert.ok(Number.isInteger(z.ms) && z.ms >= 0);
  }
  assert.match(lauf[0].detail, /nachrichten=1 kb=\d+/);
  assert.match(lauf[2].detail, /stop=end_turn/);

  // Was die App meldet
  const meldung = await post(funktion.url, { token: `tok-${AMY}`, koerper: { art: 'protokoll', fassung: '19', lauf: 'abc123', ereignis: 'fehler', detail: 'text=Die Verbindung ist abgerissen. nach=151s', modell: 'claude-fable-5-2', aufwand: 'high' } });
  assert.equal(meldung.status, 200);
  const z = attrappe.protokoll.at(-1);
  assert.equal(z.ereignis, 'app:fehler');
  assert.equal(z.lauf, 'abc123');
  assert.equal(z.aufwand, 'high');
  assert.ok(!JSON.stringify(attrappe.protokoll.slice(vorher)).includes(geheim), 'kein Inhalt im Protokoll');

  // Nicht freigeschaltet: keine Meldung; abgelaufene Anmeldung wird vermerkt
  const anzahl = attrappe.protokoll.length;
  assert.equal((await post(funktion.url, { token: `tok-${GAST}`, koerper: { art: 'protokoll', ereignis: 'x' } })).status, 403);
  assert.equal(attrappe.protokoll.length, anzahl);
  await post(funktion.url, { token: 'tok-gefaelscht', koerper: frageAn('Hallo') });
  assert.equal(attrappe.protokoll.at(-1).ereignis, 'anmeldung-abgelaufen');
});

test('Erst live, dann im Hintergrund: zu lange Antworten steigen um, fertige Werkzeugrunden gehen mit (21.12.2026)', async () => {
  const kurz = await starteFunktion({ attrappe: attrappe.url, erlaubt: [AMY], urspruenge: [URSPRUNG], umstieg: 1500 });
  try {
    const frag = (text, mehr = {}) => post(kurz.url, { token: `tok-${AMY}`, koerper: {
      fassung: '20', kontext: { aufwand: 'xhigh', modell: 'claude-fable-5-2', ...mehr }, nachrichten: [{ role: 'user', content: text }] } });

    // Kurz: live wie immer, auch mit „Sehr hoch“, kein Auftrag
    const stapelVorher = attrappe.stapel.size;
    const kurzE = await ereignisse(await frag('Kurze Frage'));
    assert.ok(kurzE.some((e) => e.t === 'fertig'));
    assert.equal(attrappe.stapel.size, stapelVorher);

    // Zu lang: erst Live-Text, dann der Umstieg mit einer Auftragsnummer
    const protVorher = attrappe.protokoll.length;
    const e = await ereignisse(await frag('Fass mein Skript zusammen, endlos'));
    const live = attrappe.anfragen.at(-1);
    assert.ok(e.some((x) => x.t === 'text'), 'erst live');
    const um = e.at(-1);
    assert.equal(um.t, 'hintergrund');
    assert.match(um.stapel, /^msgbatch_/);
    assert.deepEqual(um.nachrichten, []);
    assert.ok(!e.some((x) => x.t === 'fertig' || x.t === 'fehler'));
    for (let i = 0; i < 40 && !live.abgebrochen; i++) await new Promise((r) => setTimeout(r, 50));
    assert.equal(live.abgebrochen, true, 'der Live-Teil wird abgebrochen');
    const s = attrappe.stapel.get(um.stapel);
    assert.deepEqual(s.params.messages, [{ role: 'user', content: 'Fass mein Skript zusammen, endlos' }]);
    assert.deepEqual(s.params.output_config, { effort: 'xhigh' });
    assert.equal(s.params.fallbacks, undefined);
    for (let i = 0; i < 40 && !attrappe.protokoll.slice(protVorher).some((z) => z.ereignis === 'umstieg'); i++) await new Promise((r) => setTimeout(r, 50));
    const z = attrappe.protokoll.slice(protVorher).find((x) => x.ereignis === 'umstieg');
    assert.match(z.detail, /^stapel=\w{8} zeichen=\d+ runden=0$/);
    assert.equal(z.fassung, '20');

    // Werkzeug schon live benutzt: Aufruf und Ergebnis gehen mit
    const w = await ereignisse(await frag('Schreib einen Brief, endlos'));
    const wu = w.at(-1);
    assert.equal(wu.t, 'hintergrund');
    assert.deepEqual(wu.nachrichten.map((n) => n.role), ['assistant', 'user']);
    assert.equal(wu.nachrichten[1].content[0].type, 'tool_result');
    const ws = attrappe.stapel.get(wu.stapel);
    assert.equal(ws.params.messages.length, 3);
    assert.equal(ws.params.messages.at(-1).content[0].type, 'tool_result');

    // Mit Ultracode kein Umstieg (die Helfer kann ein Stapel nicht ausführen)
    const ctrl = new AbortController();
    const u = await fetch(kurz.url, {
      method: 'POST', signal: ctrl.signal,
      headers: { Authorization: `Bearer tok-${AMY}`, 'Content-Type': 'application/json', Origin: URSPRUNG },
      body: JSON.stringify({ fassung: '20', kontext: { aufwand: 'high', modell: 'claude-opus-5-5', ultracode: true }, nachrichten: [{ role: 'user', content: 'Noch mehr, endlos' }] }),
    });
    const leser = u.body.getReader();
    let text = '';
    const ende = Date.now() + 3000;
    while (Date.now() < ende) {
      const { value, done } = await Promise.race([leser.read(), new Promise((r) => setTimeout(() => r({}), ende - Date.now()))]);
      if (done) break;
      if (value) text += new TextDecoder().decode(value);
    }
    ctrl.abort();
    assert.match(text, /"t":"text"/);
    assert.doesNotMatch(text, /"t":"hintergrund"/);
  } finally {
    await kurz.schliessen();
  }
});
