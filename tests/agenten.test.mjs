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
  funktion = await starteFunktion({ attrappe: attrappe.url, erlaubt: [AMY, ICH], urspruenge: [URSPRUNG] });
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
