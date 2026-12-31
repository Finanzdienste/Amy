/*
 * Agenten (Bereich Code) und geplante Aufgaben in der Funktion amy-chat,
 * gegen die Attrappe von Managed Agents. Es fließt kein Geld.
 */

import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { NUTZER, starteAttrappe } from './attrappe.mjs';
import { starteFunktion } from './umgebung.mjs';

const AMY = NUTZER['amy@test.de'].id;
const ICH = NUTZER['ich@test.de'].id;
const URSPRUNG = 'https://finanzdienste.github.io';

let attrappe;
let funktion;

before(async () => {
  attrappe = await starteAttrappe();
  funktion = await starteFunktion({ attrappe: attrappe.url, erlaubt: [AMY, ICH], urspruenge: [URSPRUNG], startGeduld: 6000 });
});

after(async () => {
  await funktion?.schliessen();
  await attrappe?.schliessen();
});

async function frag(koerper, wer = AMY) {
  const a = await fetch(funktion.url, {
    method: 'POST',
    headers: { Authorization: `Bearer tok-${wer}`, 'Content-Type': 'application/json', Origin: URSPRUNG },
    body: JSON.stringify({ fassung: '22', ...koerper }),
  });
  return { status: a.status, daten: await a.json() };
}

test('Aufgabe starten: Umgebung und Agent einmal, Sitzung mit Modell, Aufwand, Budget und „Über mich“', async () => {
  const a = await frag({ art: 'aufgabe-start', text: 'Recherchiere Zugverbindungen nach Wien', modell: 'claude-sonnet-5-5', aufwand: 'high', ueberMich: 'Ich heiße Amy.', datum: 'Sonntag, 27. Dezember 2026' });
  assert.equal(a.status, 200, JSON.stringify(a.daten));
  assert.match(a.daten.sitzung, /^sesn_/);
  assert.equal(a.daten.titel, 'Recherchiere Zugverbindungen nach Wien');
  assert.equal(attrappe.agenten.umgebungen.length, 1);
  assert.equal(attrappe.agenten.umgebungen[0].config.networking.type, 'unrestricted');
  assert.equal(attrappe.agenten.agenten.length, 1);
  assert.deepEqual(attrappe.agenten.agenten[0].tools[0].default_config.permission_policy, { type: 'auto' });
  const s = attrappe.agenten.sitzungen.get(a.daten.sitzung).body;
  assert.equal(s.agent.type, 'agent_with_overrides');
  assert.deepEqual(s.agent.model, { id: 'claude-sonnet-5-5', effort: 'high' });
  assert.match(s.agent.system, /Ich heiße Amy\./);
  assert.match(s.agent.system, /27\. Dezember 2026/);
  assert.deepEqual(s.budget, { type: 'limit', max_list_cost: { amount: '500', currency: 'USD' } });
  assert.equal(s.environment_id, attrappe.agenten.umgebungen[0].id);
  // In der Datenbank steht nur, wem die Sitzung gehört, kein Text
  const zeile = attrappe.tabellen.aufgaben.find((z) => z.sitzung === a.daten.sitzung);
  assert.equal(zeile.nutzer, AMY);
  assert.equal(zeile.modell, 'claude-sonnet-5-5');

  // Die zweite Aufgabe nimmt Umgebung und Agent von der ersten
  const b = await frag({ art: 'aufgabe-start', text: 'Noch was', modell: 'unbekannt' });
  assert.equal(b.status, 200);
  assert.equal(attrappe.agenten.umgebungen.length, 1);
  assert.equal(attrappe.agenten.agenten.length, 1);
  assert.deepEqual(attrappe.agenten.sitzungen.get(b.daten.sitzung).body.agent.model, { id: 'claude-opus-5-5', effort: 'medium' });
});

/* Startet eine Aufgabe mit Kennung und sagt, wie viele Sitzungen dabei entstanden sind. */
async function starte(kennung, { text = `Aufgabe ${kennung}`, wer = AMY, mal = 1 } = {}) {
  const vorher = attrappe.agenten.sitzungen.size;
  const antworten = await Promise.all(Array.from({ length: mal }, () => frag({ art: 'aufgabe-start', kennung, text }, wer)));
  return { antworten, neu: attrappe.agenten.sitzungen.size - vorher };
}
const vermerk = (kennung, wer = AMY) => attrappe.tabellen.starts.find((z) => z.kennung === kennung && z.nutzer === wer);

test('Genau einmal (31.12.2026): Dieselbe Kennung gibt die laufende Aufgabe zurück, auch gleichzeitig', async () => {
  // Tobi, 31.12.2026: „Ja mach“ auf „Eine Aufgabe, die ohne Netz gestellt wurde, kann doppelt starten. …“
  const a = await starte('kennung-eins', { text: 'Räum den Schrank auf' });
  assert.deepEqual([a.antworten[0].status, a.neu], [200, 1]);
  const { sitzung } = a.antworten[0].daten;
  assert.equal(attrappe.agenten.sitzungen.get(sitzung).body.metadata.kennung, 'kennung-eins');
  assert.equal(vermerk('kennung-eins').sitzung, sitzung);
  assert.equal(a.antworten[0].daten.schon, undefined);

  // Der zweite Versuch – inzwischen ist sie fertig, und das sagt die Antwort auch
  assert.equal((await frag({ art: 'aufgabe-stand', sitzung })).daten.status, 'fertig');
  const b = await starte('kennung-eins', { text: 'Räum den Schrank auf' });
  assert.deepEqual([b.antworten[0].status, b.neu], [200, 0]);
  const { erstellt, ...rest } = b.antworten[0].daten;
  assert.deepEqual(rest, { sitzung, titel: 'Räum den Schrank auf', status: 'fertig', schon: true });
  assert.ok(Date.parse(erstellt) > 0);
  assert.equal(attrappe.tabellen.aufgaben.filter((z) => z.sitzung === sitzung).length, 1, 'einmal in der Liste');
  assert.deepEqual(attrappe.protokoll.filter((z) => z.ereignis === 'aufgabe-start').slice(-2).map((z) => z.detail), [null, 'lief schon']);

  // Drei Versuche auf einmal (App zu und sofort wieder auf), und das Anlegen dauert
  attrappe.steuerung.sitzungen = [{ warten: 1500 }];
  const c = await starte('kennung-zwei', { mal: 3 });
  assert.equal(c.neu, 1);
  assert.deepEqual(c.antworten.map((x) => x.status), [200, 200, 200]);
  assert.equal(new Set(c.antworten.map((x) => x.daten.sitzung)).size, 1, 'alle drei bekommen dieselbe');

  // Eine andere Person mit derselben Kennung, eine andere Kennung und die App bis Fassung 25 (ohne): je eine eigene
  const fremd = await starte('kennung-eins', { wer: ICH });
  assert.equal(fremd.neu, 1);
  assert.notEqual(fremd.antworten[0].daten.sitzung, sitzung);
  const wieder = await starte('kennung-eins');
  assert.deepEqual([wieder.neu, wieder.antworten[0].daten.sitzung], [0, sitzung], 'und jede behält ihre');
  attrappe.tabellen.aufgaben.splice(attrappe.tabellen.aufgaben.findIndex((z) => z.nutzer === ICH), 1);
  assert.equal((await starte('kennung-drei')).neu, 1);
  assert.equal((await starte(undefined, { text: 'ohne Kennung', mal: 2 })).neu, 2);
  assert.equal((await starte("eq.1'; drop", { text: 'unsinnige Kennung', mal: 2 })).neu, 2, 'zählt wie keine');
});

test('Genau einmal: Der erste Versuch ist mittendrin abgebrochen', async () => {
  const start = (kennung, alter) => attrappe.tabellen.starts.push({ nutzer: AMY, kennung, sitzung: null, versuch: new Date(Date.now() - alter).toISOString() });

  // Die Sitzung gab es schon, nur steht sie nirgends: Die Liste bei Anthropic kennt sie
  const a = await starte('abbruch-eins');
  const { sitzung } = a.antworten[0].daten;
  vermerk('abbruch-eins').sitzung = null;
  attrappe.tabellen.aufgaben.splice(attrappe.tabellen.aufgaben.findIndex((z) => z.sitzung === sitzung), 1);
  await Promise.all([1, 2, 3].map(() => frag({ art: 'aufgabe-start', text: 'jüngere, damit sie blättern muss' })));
  const b = await starte('abbruch-eins');
  assert.deepEqual([b.neu, b.antworten[0].status, b.antworten[0].daten.sitzung], [0, 200, sitzung]);
  assert.equal(vermerk('abbruch-eins').sitzung, sitzung);
  assert.ok(attrappe.tabellen.aufgaben.some((z) => z.sitzung === sitzung && z.nutzer === AMY), 'und steht wieder in der Liste');

  // Gerade erst vorgemerkt und noch keine Sitzung: Der andere könnte noch dabei sein – nichts starten, später noch einmal
  start('abbruch-zwei', 20_000);
  const c = await starte('abbruch-zwei');
  assert.deepEqual([c.neu, c.antworten[0].status, c.antworten[0].daten.spaeter], [0, 503, true]);
  // Nach drei Minuten ist er sicher zu Ende: Jetzt startet einer, auch wenn zwei fragen
  vermerk('abbruch-zwei').versuch = new Date(Date.now() - 200_000).toISOString();
  const d = await starte('abbruch-zwei', { mal: 2 });
  assert.equal(d.neu, 1);
  assert.deepEqual(d.antworten.map((x) => x.status), [200, 200]);
  assert.equal(d.antworten[0].daten.sitzung, d.antworten[1].daten.sitzung);
});

test('Genau einmal: Anthropic oder die Datenbank antwortet nicht', async () => {
  // Die Sitzung entsteht, aber die Antwort geht verloren oder ist ein Fehler. Das SDK allein versuchte es dann einfach
  // noch einmal, und es gäbe zwei
  for (const [kennung, wie] of [['verloren-eins', { verloren: true }], ['verloren-fehler', { status: 500, trotzdem: true }]]) {
    attrappe.steuerung.sitzungen = [wie];
    const a = await starte(kennung);
    assert.deepEqual([a.neu, a.antworten[0].status], [1, 200], kennung);
    assert.equal(attrappe.agenten.sitzungen.get(a.antworten[0].daten.sitzung).body.metadata.kennung, kennung);
  }

  // Verloren, und die Liste geht auch nicht: im Zweifel nichts starten – beim nächsten Mal klärt es sich
  attrappe.steuerung.sitzungen = [{ verloren: true }];
  attrappe.steuerung.ohneListe = 503;
  const b = await starte('verloren-zwei');
  assert.deepEqual([b.neu, b.antworten[0].status, b.antworten[0].daten.spaeter], [1, 503, true]);
  attrappe.steuerung.ohneListe = null;
  const b2 = await starte('verloren-zwei');
  assert.deepEqual([b2.neu, b2.antworten[0].status], [0, 200]);

  // Überlastet: Es entsteht keine, also noch einmal versuchen
  attrappe.steuerung.sitzungen = [{ status: 529 }, { status: 429 }];
  const c = await starte('ueberlastet');
  assert.deepEqual([c.neu, c.antworten[0].status, attrappe.steuerung.sitzungen.length], [1, 200, 0]);

  // Abgelehnt: ein klarer Fehler, und der nächste Versuch muss nicht warten
  attrappe.steuerung.sitzungen = [{ status: 400 }];
  const d = await starte('abgelehnt');
  assert.deepEqual([d.neu, d.antworten[0].status, d.antworten[0].daten.spaeter], [0, 502, undefined]);
  assert.match(d.antworten[0].daten.fehler, /abgelehnt/);
  assert.equal(vermerk('abgelehnt'), undefined, 'wieder frei');
  assert.equal((await starte('abgelehnt')).neu, 1);

  // Ohne den Vermerk startet nichts, und ohne Eintrag in der Liste heißt es nicht „gescheitert“
  attrappe.steuerung.kaputt = { starts: 500 };
  const e = await starte('datenbank-weg');
  assert.deepEqual([e.neu, e.antworten[0].status, e.antworten[0].daten.spaeter], [0, 503, true]);
  attrappe.steuerung.kaputt = { aufgaben: 500 };
  const f = await starte('datenbank-weg');
  assert.deepEqual([f.neu, f.antworten[0].status, f.antworten[0].daten.spaeter], [1, 503, true]);
  attrappe.steuerung.kaputt = {};
  const g = await starte('datenbank-weg');
  assert.deepEqual([g.neu, g.antworten[0].status], [0, 200]);
  assert.equal(attrappe.tabellen.aufgaben.filter((z) => z.sitzung === g.antworten[0].daten.sitzung).length, 1);

  // Fehlt die Tabelle ganz, startet sie wie früher ohne den Schutz – besser als nie, und es steht im Protokoll
  attrappe.steuerung.kaputt = { starts: 404 };
  const h = await starte('ohne-tabelle');
  assert.deepEqual([h.neu, h.antworten[0].status, attrappe.protokoll.at(-1).detail], [1, 200, 'ohne Vermerk']);
  attrappe.steuerung.kaputt = {};
  // Nimmt Anthropic die Abfrage der Liste nicht an, bleibt es nicht für immer offen
  attrappe.steuerung.ohneListe = 400;
  attrappe.tabellen.starts.push({ nutzer: AMY, kennung: 'liste-falsch', sitzung: null, versuch: new Date(Date.now() - 200_000).toISOString() });
  const i = await starte('liste-falsch');
  assert.deepEqual([i.neu, i.antworten[0].status], [1, 200]);
  attrappe.steuerung.ohneListe = null;
});

test('Stand: Ereignisse in kurzer Form, ab einer ID, Dateien und Kosten', async () => {
  const { daten } = await frag({ art: 'aufgabe-start', text: 'Schreib eine Zusammenfassung' });
  const stand = await frag({ art: 'aufgabe-stand', sitzung: daten.sitzung });
  assert.equal(stand.status, 200);
  assert.equal(stand.daten.status, 'fertig');
  const arten = stand.daten.ereignisse.map((e) => e.art);
  assert.deepEqual(arten, ['du', 'laeuft', 'werkzeug', 'ergebnis', 'claude', 'pause']);
  assert.equal(stand.daten.ereignisse[0].text, 'Schreib eine Zusammenfassung');
  assert.equal(stand.daten.ereignisse[2].name, 'write');
  assert.equal(stand.daten.ereignisse[2].kurz, '/mnt/session/outputs/ergebnis.md');
  assert.equal(stand.daten.ereignisse[4].text, 'Erledigt: Schreib eine Zusammenfassung');
  assert.deepEqual(stand.daten.dateien.map((d) => d.name), ['ergebnis.md']);
  assert.equal(stand.daten.kosten, 0.07);
  // Kosten genau einmal aufgeschrieben, auch beim zweiten Nachfragen
  const vorher = attrappe.kosten.filter((k) => k.modell === 'agent:claude-opus-5-5').length;
  const nochmal = await frag({ art: 'aufgabe-stand', sitzung: daten.sitzung, nach: stand.daten.ereignisse.at(-1).id });
  assert.deepEqual(nochmal.daten.ereignisse, []);
  assert.equal(attrappe.kosten.filter((k) => k.modell === 'agent:claude-opus-5-5').length, vorher);
  assert.ok(attrappe.kosten.some((k) => k.modell === 'agent:claude-opus-5-5' && Math.abs(k.usd - 0.07) < 1e-9));

  // Datei holen
  const datei = await frag({ art: 'aufgabe-datei', sitzung: daten.sitzung, datei: stand.daten.dateien[0].id });
  assert.equal(datei.status, 200);
  assert.equal(Buffer.from(datei.daten.daten, 'base64').toString(), '# Ergebnis\n');
  assert.equal((await frag({ art: 'aufgabe-datei', sitzung: daten.sitzung, datei: 'file_fremd' })).status, 404);

  // Weiterschreiben
  const s = await frag({ art: 'aufgabe-senden', sitzung: daten.sitzung, text: 'Kürzer bitte' });
  assert.equal(s.status, 200);
  const stand2 = await frag({ art: 'aufgabe-stand', sitzung: daten.sitzung, nach: stand.daten.ereignisse.at(-1).id });
  assert.equal(stand2.daten.ereignisse[0].text, 'Kürzer bitte');
  assert.equal(stand2.daten.ereignisse.at(-2).text, 'Erledigt: Kürzer bitte');
});

test('Erlaubnis: wartet, Erlauben und Ablehnen gehen als Bestätigung an Anthropic', async () => {
  const { daten } = await frag({ art: 'aufgabe-start', text: 'Räum auf, mit erlaubnis' });
  const stand = await frag({ art: 'aufgabe-stand', sitzung: daten.sitzung });
  assert.equal(stand.daten.status, 'wartet');
  assert.equal(stand.daten.offen.length, 1);
  const frage = stand.daten.ereignisse.find((e) => e.id === stand.daten.offen[0]);
  assert.equal(frage.name, 'bash');
  assert.equal(frage.kurz, 'rm -rf alt/');
  assert.equal(frage.erlaubnis, 'ask');
  assert.equal((await frag({ art: 'aufgabe-erlauben', sitzung: daten.sitzung, ereignis: 'kaputt' })).status, 400);
  const ok = await frag({ art: 'aufgabe-erlauben', sitzung: daten.sitzung, ereignis: frage.id, erlauben: true });
  assert.equal(ok.status, 200);
  assert.deepEqual(attrappe.agenten.gesendet.at(-1), { sitzung: daten.sitzung, type: 'user.tool_confirmation', tool_use_id: frage.id, result: 'allow' });
  const danach = await frag({ art: 'aufgabe-stand', sitzung: daten.sitzung });
  assert.equal(danach.daten.status, 'fertig');
  assert.deepEqual(danach.daten.offen, []);
  assert.equal(danach.daten.ereignisse.filter((e) => e.art === 'claude').at(-1).text, 'Alte Dateien gelöscht.');

  // Ablehnen mit Begründung für Claude
  const zwei = await frag({ art: 'aufgabe-start', text: 'Nochmal mit erlaubnis' });
  const st = await frag({ art: 'aufgabe-stand', sitzung: zwei.daten.sitzung });
  await frag({ art: 'aufgabe-erlauben', sitzung: zwei.daten.sitzung, ereignis: st.daten.offen[0], erlauben: false });
  const nein = attrappe.agenten.gesendet.at(-1);
  assert.equal(nein.result, 'deny');
  assert.match(nein.deny_message, /abgelehnt/);
});

test('Stopp, Liste mit Status, Archivieren; fremde Aufgaben gibt es nicht', async () => {
  attrappe.steuerung.agentRunden = 3;
  const { daten } = await frag({ art: 'aufgabe-start', text: 'Lange Arbeit' });
  const laeuft = await frag({ art: 'aufgabe-stand', sitzung: daten.sitzung });
  assert.equal(laeuft.daten.status, 'laeuft');
  assert.equal(laeuft.daten.dateien, undefined);
  assert.equal((await frag({ art: 'aufgabe-stopp', sitzung: daten.sitzung })).status, 200);
  assert.equal(attrappe.agenten.gesendet.at(-1).type, 'user.interrupt');
  attrappe.steuerung.agentRunden = 1;

  const liste = await frag({ art: 'aufgabe-liste' });
  assert.equal(liste.status, 200);
  const eintrag = liste.daten.aufgaben.find((x) => x.sitzung === daten.sitzung);
  assert.equal(eintrag.titel, 'Lange Arbeit');
  assert.equal(eintrag.status, 'fertig');
  assert.equal(liste.daten.aufgaben[0].sitzung, daten.sitzung, 'neueste zuerst');

  assert.equal((await frag({ art: 'aufgabe-archivieren', sitzung: daten.sitzung })).status, 200);
  assert.equal((await frag({ art: 'aufgabe-liste' })).daten.aufgaben.find((x) => x.sitzung === daten.sitzung).archiviert, true);

  // Tobi sieht Amys Aufgaben nicht und kann sie nicht steuern
  assert.equal((await frag({ art: 'aufgabe-liste' }, ICH)).daten.aufgaben.length, 0);
  assert.equal((await frag({ art: 'aufgabe-stand', sitzung: daten.sitzung }, ICH)).status, 404);
  assert.equal((await frag({ art: 'aufgabe-senden', sitzung: daten.sitzung, text: 'x' }, ICH)).status, 404);
  assert.equal((await frag({ art: 'aufgabe-start', text: '  ' })).status, 400);
});

test('Geplante Aufgaben: anlegen (Cron, Berlin), Liste, Pause, jetzt ausführen, Läufe in der Liste, löschen', async () => {
  const falsch = await frag({ art: 'plan-anlegen', name: 'Morgens', text: 'Wetter', zeit: { art: 'taeglich', stunde: 25 } });
  assert.equal(falsch.status, 400);
  const a = await frag({ art: 'plan-anlegen', name: 'Morgens', text: 'Fass mir das Wetter zusammen', zeit: { art: 'wochentags', stunde: 7, minute: 30 }, modell: 'claude-haiku-5-5', aufwand: 'low' });
  assert.equal(a.status, 200, JSON.stringify(a.daten));
  const d = attrappe.agenten.plaene.get(a.daten.plan.id);
  assert.deepEqual(d.schedule.expression, '30 7 * * 1-5');
  assert.equal(d.schedule.timezone, 'Europe/Berlin');
  // Eigener Agent mit Modell und Aufwand (Deployments nehmen keine Abweichungen an)
  const eigener = attrappe.agenten.agenten.find((x) => x.id === d.agent);
  assert.deepEqual(eigener.model, { id: 'claude-haiku-5-5', effort: 'low' });
  assert.equal(eigener.name, 'Frag mal: Morgens');
  assert.equal(a.daten.plan.modell, 'claude-haiku-5-5');
  assert.equal(a.daten.plan.naechste, '2026-12-28T06:00:00Z');
  assert.equal(a.daten.plan.text, 'Fass mir das Wetter zusammen');

  const liste = await frag({ art: 'plan-liste' });
  assert.deepEqual(liste.daten.plaene.map((p) => [p.name, p.aktiv]), [['Morgens', true]]);
  assert.equal((await frag({ art: 'plan-liste' }, ICH)).daten.plaene.length, 0);

  const pause = await frag({ art: 'plan-pausieren', id: a.daten.plan.id });
  assert.equal(pause.daten.plan.pausiert, true);
  assert.equal((await frag({ art: 'plan-pausieren', id: a.daten.plan.id, pause: false })).daten.plan.pausiert, false);

  const jetzt = await frag({ art: 'plan-jetzt', id: a.daten.plan.id });
  assert.match(jetzt.daten.sitzung, /^sesn_/);
  // Ein Lauf, den Anthropic selbst gestartet hat, landet über die Liste bei Amy
  const lauf = await fetch(`${attrappe.url}/v1/deployments/${a.daten.plan.id}/run`, { method: 'POST', body: '{}' }).then((r) => r.json());
  const aufgaben = (await frag({ art: 'aufgabe-liste' })).daten.aufgaben;
  assert.ok(aufgaben.some((x) => x.sitzung === jetzt.daten.sitzung && x.plan === a.daten.plan.id && x.titel === 'Morgens'));
  assert.ok(aufgaben.some((x) => x.sitzung === lauf.session_id && x.plan === a.daten.plan.id));

  assert.equal((await frag({ art: 'plan-loeschen', id: a.daten.plan.id }, ICH)).status, 404);
  assert.equal((await frag({ art: 'plan-loeschen', id: a.daten.plan.id })).status, 200);
  assert.equal(d.status, 'archived');
  assert.equal(eigener.archiviert, true);
  assert.notEqual(attrappe.agenten.agenten[0].archiviert, true, 'der gemeinsame Agent bleibt');
  assert.equal((await frag({ art: 'plan-liste' })).daten.plaene.length, 0);
});
