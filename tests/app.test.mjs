/*
 * Die ganze App im Browser: anmelden, fragen, Antwort mitlesen, weiterfragen,
 * „Über mich“, neues Gespräch, Neuladen, Anhalten, Löschen, Abmelden, ein
 * nicht freigeschaltetes Konto und die schmale Ansicht.
 *
 * Dahinter laufen die echte Funktion amy-chat (mit Deno) und die Attrappe
 * statt Supabase und Anthropic.
 */

import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { chromium, devices } from 'playwright';
import { NUTZER, starteAttrappe } from './attrappe.mjs';
import { starteFunktion } from './umgebung.mjs';
import { starteStatisch } from './statisch.mjs';

let attrappe;
let funktion;
let statisch;
let browser;
const konfig = {};
// Pfad → Funktion, die den Text der Datei ändert: so stellt ein Test eine neue Fassung bereit
const ersatz = new Map();

before(async () => {
  attrappe = await starteAttrappe();
  statisch = await starteStatisch({ konfig, ersatz });
  funktion = await starteFunktion({
    attrappe: attrappe.url,
    erlaubt: [NUTZER['amy@test.de'].id, NUTZER['ich@test.de'].id],
    urspruenge: [statisch.url],
    // Erst live, nach 6 Sekunden in den Hintergrund (sonst 2 Minuten)
    umstieg: 6000,
  });
  Object.assign(konfig, {
    supabaseUrl: attrappe.url,
    publishableKey: 'sb_publishable_test',
    funktionUrl: funktion.url,
  });
  browser = await chromium.launch();
});

after(async () => {
  await browser?.close();
  await funktion?.schliessen();
  await statisch?.schliessen();
  await attrappe?.schliessen();
});

/* Ohne begruessen: true gilt das Gerät als schon begrüßt, damit die meisten
 * Tests gleich bei der Anmeldung anfangen. */
async function neueSeite({ begruessen = false, uhr = null, ...optionen } = {}) {
  const kontext = await browser.newContext({ viewport: { width: 1200, height: 820 }, ...optionen });
  // Eine gestellte Uhr (läuft weiter, lässt sich vorspulen) – vor dem Laden, damit auch die Takte der App sie nehmen
  if (uhr) await kontext.clock.install({ time: uhr });
  if (!begruessen) {
    await kontext.addInitScript(() => { try { localStorage.setItem('fragmal.begruesst', '1'); } catch { /* abgeschotteter Rahmen eines Artefakts */ } });
  }
  const seite = await kontext.newPage();
  const fehler = [];
  seite.on('pageerror', (e) => fehler.push(String(e)));
  seite.on('console', (m) => {
    if (m.type() === 'error' && !/Failed to load resource/.test(m.text())) fehler.push(m.text());
  });
  seite.on('dialog', (d) => d.accept());
  await seite.goto(`${statisch.url}/`);
  return { seite, kontext, fehler };
}

/* Meldet an und überspringt die Einführung, falls sie kommt. Mit
 * einfuehrung: true bleibt sie stehen. */
async function melde(seite, email, passwort, { einfuehrung = false } = {}) {
  await seite.fill('input[name=email]', email);
  await seite.fill('input[name=passwort]', passwort);
  await seite.$eval('#anmeldeform .meldung', (el) => { el.textContent = ''; });
  await seite.click('#anmeldeform button[type=submit]');
  // Entweder eine Fehlermeldung oder die fertig gezeichnete App
  await seite.waitForSelector('.meldung:not(:empty), #verlauf > *');
  if (!einfuehrung && await seite.locator('.einf').count()) {
    await seite.click('.einf [data-einf=ende]');
    await seite.waitForSelector('.einf', { state: 'detached' });
  }
}

let gezaehlt = 0;

async function frage(seite, text) {
  gezaehlt = attrappe.anfragen.length;
  await seite.fill('#frage', text);
  await seite.press('#frage', 'Enter');
}

/* Wartet, bis die Anfrage bei der Attrappe war und die App die Antwort fertig
 * gezeichnet hat. Nur auf das Verschwinden von #laufend zu warten reicht
 * nicht: Direkt nach dem Senden ist es noch gar nicht da. */
async function warteAufAntwort(seite) {
  for (let i = 0; i < 200 && attrappe.anfragen.length <= gezaehlt; i++) await seite.waitForTimeout(25);
  assert.ok(attrappe.anfragen.length > gezaehlt, 'keine Anfrage bei der Attrappe angekommen');
  const eintrag = attrappe.anfragen.at(-1);
  for (let i = 0; i < 400 && !eintrag.fertig && !eintrag.abgebrochen; i++) await seite.waitForTimeout(25);
  await seite.waitForSelector('#laufend', { state: 'detached' });
}

test('der ganze Weg mit einem freigeschalteten Konto', async () => {
  const { seite, kontext, fehler } = await neueSeite();

  // Falsches Passwort
  await melde(seite, 'amy@test.de', 'falsch');
  await seite.waitForSelector('.meldung:has-text("E-Mail oder Passwort stimmt nicht.")');

  // Richtig
  await melde(seite, 'amy@test.de', 'geheim-amy');
  // Die Startseite wie in der Claude-App: Begrüßung mit dem Namen aus der E-Mail
  await seite.waitForSelector('.leer h2.gruss:has-text("Amy")');

  // Erste Frage
  const start = attrappe.anfragen.length;
  await frage(seite, 'Hallo, wer bist du?');
  await seite.waitForSelector('.von-mir .blase:has-text("Hallo, wer bist du?")');
  await warteAufAntwort(seite);
  const antwort1 = seite.locator('.von-claude .md').last();
  assert.equal(await antwort1.locator('strong').innerText(), 'wichtig');
  assert.equal(await antwort1.locator('li').count(), 2);
  assert.match(await antwort1.innerText(), /Du hast gefragt: Hallo, wer bist du\?/);
  assert.equal(await seite.locator('.eintrag').count(), 1);
  assert.equal(await seite.locator('#titel').innerText(), 'Hallo, wer bist du?');
  const a1 = attrappe.anfragen[start];
  assert.deepEqual(a1.koerper.messages, [{ role: 'user', content: 'Hallo, wer bist du?' }]);
  assert.doesNotMatch(a1.koerper.system[0].text, /ueber_mich/);

  // „Über mich“ eintragen
  await seite.click('button:has-text("Über mich & Einstellungen")');
  await seite.fill('#ueber-mich', 'Ich heiße Amy und mag kurze Antworten.');
  await seite.click('button:has-text("Speichern")');
  await seite.waitForSelector('.gespeichert:has-text("Gespeichert")');
  assert.match(await seite.locator('#einstellungen').innerText(), /in dieser App auf diesem Gerät: unter 1 Cent|in dieser App auf diesem Gerät: 0,01/);
  await seite.click('#einstellungen button[value=zu]');

  // Zweite Frage im selben Gespräch: alles davor geht unverändert mit,
  // auch der Systemtext (das neue „Über mich“ gilt erst für neue Gespräche).
  await frage(seite, 'Und noch was');
  await warteAufAntwort(seite);
  const a2 = attrappe.anfragen.at(-1);
  assert.equal(a2.koerper.system[0].text, a1.koerper.system[0].text);
  assert.equal(a2.koerper.messages.length, 3);
  assert.deepEqual(a2.koerper.messages[0], a1.koerper.messages[0]);
  assert.equal(a2.koerper.messages[1].role, 'assistant');
  assert.deepEqual(a2.koerper.messages[1].content[0], { type: 'thinking', thinking: '', signature: `sig-${a1.nr}` });
  assert.equal(a2.koerper.messages[1].content[1].type, 'text');
  assert.match(a2.koerper.messages[1].content[1].text, /^Antwort \d+: Das ist \*\*wichtig\*\*\./);
  assert.deepEqual(a2.koerper.messages[2], { role: 'user', content: 'Und noch was' });

  // Neues Gespräch: jetzt mit „Über mich“
  await seite.click('.leiste .knopf-neu');
  await seite.waitForSelector('.leer');
  await frage(seite, 'Neues Thema');
  await warteAufAntwort(seite);
  const a3 = attrappe.anfragen.at(-1);
  assert.match(a3.koerper.system[0].text, /<ueber_mich>\nIch heiße Amy und mag kurze Antworten\.\n<\/ueber_mich>/);
  assert.equal(a3.koerper.messages.length, 1);
  assert.equal(await seite.locator('.eintrag').count(), 2);

  // Neu laden: angemeldet, Gespräche noch da
  await seite.reload();
  await seite.waitForSelector('.eintrag');
  assert.equal(await seite.locator('.eintrag').count(), 2);
  await seite.click('.eintrag-knopf:has-text("Hallo, wer bist du?")');
  await seite.waitForSelector('.von-mir .blase:has-text("Und noch was")');
  assert.equal(await seite.locator('.nachricht').count(), 4);

  // Abgelaufenes Token wird still erneuert
  await seite.evaluate(() => {
    const s = JSON.parse(localStorage.getItem('fragmal.sitzung'));
    s.ablauf = 0;
    s.zugang = 'tok-abgelaufen';
    localStorage.setItem('fragmal.sitzung', JSON.stringify(s));
  });
  await seite.reload();
  await seite.click('.eintrag-knopf:has-text("Hallo, wer bist du?")');

  // HTML in einer Antwort wird nicht ausgeführt
  await frage(seite, 'xss bitte');
  await warteAufAntwort(seite);
  const letzte = seite.locator('.von-claude .md').last();
  assert.match(await letzte.innerText(), /<img src=x/);
  assert.equal(await letzte.locator('img, script').count(), 0);
  assert.equal(await seite.evaluate(() => window.__xss), undefined);

  // Anhalten mitten in der Antwort
  await frage(seite, 'bitte langsam');
  await seite.waitForSelector('#laufend .md:has-text("Wort3")');
  assert.equal(await seite.getAttribute('#senden', 'aria-label'), 'Antwort anhalten');
  await seite.click('#senden');
  await warteAufAntwort(seite);
  const angehalten = await seite.locator('.von-claude .md').last().innerText();
  assert.match(angehalten, /Wort3/);
  assert.doesNotMatch(angehalten, /Wort199/);
  const langsam = attrappe.anfragen.at(-1);
  for (let i = 0; i < 50 && !langsam.abgebrochen; i++) await seite.waitForTimeout(100);
  assert.equal(langsam.abgebrochen, true);
  // Feld leer: wieder der runde Knopf (Senden oder Sprachmodus), nicht mehr ■
  assert.notEqual(await seite.getAttribute('#senden', 'aria-label'), 'Antwort anhalten');

  // Danach geht es normal weiter; die halbe Antwort steht als Text im Verlauf
  await frage(seite, 'weiter');
  await warteAufAntwort(seite);
  const a4 = attrappe.anfragen.at(-1);
  const vorletzte = a4.koerper.messages.at(-2);
  assert.equal(vorletzte.role, 'assistant');
  assert.equal(vorletzte.content.length, 1);
  assert.equal(vorletzte.content[0].type, 'text');
  assert.match(vorletzte.content[0].text, /^Wort0 Wort1 /);
  assert.equal(a4.koerper.system[0].text, a1.koerper.system[0].text);

  // Kopieren
  await kontext.grantPermissions(['clipboard-read', 'clipboard-write']);
  await seite.locator('.von-claude .werkzeuge [data-act=kopieren]').last().click();
  await seite.waitForSelector('.werkzeuge button[aria-label="Kopiert"]');
  assert.match(await seite.evaluate(() => navigator.clipboard.readText()), /Du hast gefragt: weiter/);

  // Löschen
  await seite.hover('.eintrag:has-text("Neues Thema")');
  await seite.click('.eintrag:has-text("Neues Thema") .eintrag-weg');
  await seite.waitForFunction(() => document.querySelectorAll('.eintrag').length === 1);

  // Löschen, während die Antwort noch läuft: Das Gespräch kommt nicht zurück
  await seite.click('.leiste .knopf-neu');
  await frage(seite, 'langsam und dann weg');
  await seite.waitForSelector('#laufend .md:has-text("Wort3")');
  await seite.hover('.eintrag:has-text("langsam und dann weg")');
  await seite.click('.eintrag:has-text("langsam und dann weg") .eintrag-weg');
  await seite.waitForFunction(() => document.querySelectorAll('.eintrag').length === 1);
  await seite.waitForTimeout(300);
  await seite.reload();
  await seite.waitForSelector('.eintrag');
  assert.equal(await seite.locator('.eintrag').count(), 1);

  // Abmelden, während eine Antwort läuft: kein Skriptfehler
  await seite.click('.eintrag-knopf');
  await frage(seite, 'noch einmal langsam');
  await seite.waitForSelector('#laufend .md:has-text("Wort3")');
  await seite.click('button:has-text("Über mich & Einstellungen")');
  await seite.click('#einstellungen button:has-text("Abmelden")');
  await seite.waitForSelector('#anmeldeform');
  await seite.waitForTimeout(300);
  await melde(seite, 'amy@test.de', 'geheim-amy');
  await seite.waitForSelector('.eintrag');

  // Abmelden
  await seite.click('button:has-text("Über mich & Einstellungen")');
  await seite.click('#einstellungen button:has-text("Abmelden")');
  await seite.waitForSelector('#anmeldeform');
  assert.equal(await seite.evaluate(() => localStorage.getItem('fragmal.sitzung')), null);

  assert.deepEqual(fehler, []);
  await kontext.close();
});

test('nicht freigeschaltetes Konto sieht eine klare Meldung und keine fremden Gespräche', async () => {
  const { seite, kontext, fehler } = await neueSeite();
  // Erst Amy, damit auf diesem Gerät ein Gespräch von ihr liegt
  await melde(seite, 'amy@test.de', 'geheim-amy');
  await seite.waitForSelector('.leer');
  await frage(seite, 'Amys Frage');
  await warteAufAntwort(seite);
  await seite.click('button:has-text("Über mich & Einstellungen")');
  await seite.click('#einstellungen button:has-text("Abmelden")');

  const vorher = attrappe.anfragen.length;
  await melde(seite, 'gast@test.de', 'geheim-gast');
  await seite.waitForSelector('.leer');
  assert.equal(await seite.locator('.eintrag').count(), 0);
  await frage(seite, 'Hallo');
  await seite.waitForSelector('.hinweis.fehler:has-text("Dieses Konto ist für die App nicht freigeschaltet.")');
  assert.equal(await seite.locator('.hinweis button:has-text("Nochmal versuchen")').count(), 1);
  assert.equal(attrappe.anfragen.length, vorher);
  assert.equal(await seite.locator('.eintrag').count(), 1);
  assert.deepEqual(fehler, []);
  await kontext.close();
});

test('schmale Ansicht: Liste als Schublade', async () => {
  const { seite, kontext, fehler } = await neueSeite({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true });
  await melde(seite, 'ich@test.de', 'geheim-ich');
  await seite.waitForSelector('.leer');
  assert.equal(await seite.isVisible('#leiste'), false);
  await seite.click('[data-act=leiste]');
  await seite.waitForFunction(() => getComputedStyle(document.querySelector('#leiste')).transform === 'none');
  assert.equal(await seite.isVisible('#leiste .knopf-neu'), true);
  await seite.click('.schleier', { position: { x: 370, y: 400 } });
  await seite.waitForFunction(() => !document.body.classList.contains('leiste-offen'));

  // Auf dem Handy macht Enter eine neue Zeile; gesendet wird mit dem Knopf
  await seite.fill('#frage', 'Zeile eins');
  await seite.press('#frage', 'Enter');
  assert.equal(await seite.locator('.nachricht').count(), 0);
  await seite.click('#senden');
  await warteAufAntwort(seite);
  assert.equal(await seite.locator('.von-claude').count(), 1);
  const breite = await seite.evaluate(() => document.documentElement.scrollWidth);
  assert.ok(breite <= 390, `waagerecht scrollbar: ${breite}`);
  assert.deepEqual(fehler, []);
  await kontext.close();
});

test('Einführung: Begrüßung, Home-Bildschirm, erste Anmeldung, „Über mich“', async () => {
  const { seite, kontext, fehler } = await neueSeite({ ...devices['iPhone 13'], begruessen: true });
  const titel = () => seite.locator('.einf h2').innerText();

  // Vor der Anmeldung: Begrüßung und, auf dem iPhone, der Home-Bildschirm
  await seite.waitForSelector('.einf');
  assert.equal(await titel(), 'Hallo!');
  assert.equal(await seite.locator('.einf-punkte span').count(), 2);
  await seite.click('.einf [data-einf=weiter]');
  assert.equal(await titel(), 'Leg dir die App auf den Home-Bildschirm');
  assert.match(await seite.locator('.einf-inhalt').innerText(), /Zum Home-Bildschirm/);
  await seite.click('.einf button:has-text("Im Browser weiter")');
  await seite.waitForSelector('#anmeldeform');

  // Beim nächsten Öffnen kommt die Begrüßung nicht wieder
  await seite.reload();
  await seite.waitForSelector('#anmeldeform');
  assert.equal(await seite.locator('.einf').count(), 0);

  // Nach der ersten Anmeldung: vier Seiten, Zurück behält das Eingetragene
  await melde(seite, 'amy@test.de', 'geheim-amy', { einfuehrung: true });
  await seite.waitForSelector('.einf');
  assert.equal(await titel(), 'Schön, dass du da bist!');
  assert.equal(await seite.locator('.einf [data-einf=zurueck]').count(), 0);
  await seite.click('.einf [data-einf=weiter]');
  assert.equal(await titel(), 'So funktioniert’s');
  await seite.click('.einf [data-einf=zurueck]');
  assert.equal(await titel(), 'Schön, dass du da bist!');
  await seite.click('.einf [data-einf=weiter]');
  await seite.click('.einf [data-einf=weiter]');
  assert.equal(await titel(), 'Gut zu wissen');
  await seite.click('.einf [data-einf=weiter]');
  assert.equal(await titel(), 'Erzähl Claude ein bisschen über dich');
  assert.equal(await seite.locator('.einf [data-einf=ende]').count(), 0);
  await seite.fill('#einf-ueber-mich', 'Ich heiße Amy.');
  await seite.click('.einf [data-einf=zurueck]');
  await seite.click('.einf [data-einf=weiter]');
  assert.equal(await seite.inputValue('#einf-ueber-mich'), 'Ich heiße Amy.');
  await seite.click('.einf button:has-text("Los geht’s")');
  await seite.waitForSelector('.einf', { state: 'detached' });

  // Die Startseite hat wie bei Claude keine Beispiele mehr, nur die Begrüßung
  assert.equal(await seite.locator('.beispiel').count(), 0);
  gezaehlt = attrappe.anfragen.length;
  await seite.fill('#frage', 'Was kann ich heute mit Nudeln, Spinat und Feta kochen?');
  await seite.click('#senden');
  await warteAufAntwort(seite);
  assert.match(attrappe.anfragen.at(-1).koerper.system[0].text, /<ueber_mich>\nIch heiße Amy\.\n<\/ueber_mich>/);

  // Nach dem Neuladen keine Einführung mehr (die Liste liegt in der
  // geschlossenen Schublade, deshalb nur „vorhanden“, nicht „sichtbar“)
  await seite.reload();
  await seite.waitForSelector('.eintrag', { state: 'attached' });
  assert.equal(await seite.locator('.einf').count(), 0);

  // Aus den Einstellungen noch einmal, mit dem gespeicherten „Über mich“
  await seite.click('[data-act=leiste]');
  await seite.click('.leiste-fuss [data-act=einstellungen]');
  await seite.click('#einstellungen button:has-text("Einführung ansehen")');
  await seite.waitForSelector('.einf');
  for (let i = 0; i < 3; i++) await seite.click('.einf [data-einf=weiter]');
  assert.equal(await seite.inputValue('#einf-ueber-mich'), 'Ich heiße Amy.');
  await seite.click('.einf [data-einf=zurueck]');
  await seite.click('.einf [data-einf=ende]');
  await seite.waitForSelector('.einf', { state: 'detached' });

  assert.deepEqual(fehler, []);
  await kontext.close();
});

test('Advisor aus älteren Gesprächen: der verschlüsselte Rat geht in der nächsten Frage unverändert mit', async () => {
  const { seite, kontext, fehler } = await neueSeite();
  await melde(seite, 'ich@test.de', 'geheim-ich');
  await frage(seite, 'Frag den Berater');
  await warteAufAntwort(seite);
  const erste = attrappe.anfragen.at(-1);
  await frage(seite, 'Danke');
  await warteAufAntwort(seite);
  const zweite = attrappe.anfragen.at(-1).koerper;
  const antwort = zweite.messages[1];
  assert.equal(antwort.role, 'assistant');
  assert.deepEqual(antwort.content.map((b) => b.type), ['thinking', 'server_tool_use', 'advisor_tool_result', 'text']);
  assert.equal(antwort.content[2].content.encrypted_content, `enc-${erste.nr}`);
  // Neu gibt es keinen Advisor; steht er schon im Gespräch, bleibt sein Werkzeug dabei
  assert.ok(!erste.koerper.tools.some((t) => t.name === 'advisor'));
  assert.equal(zweite.tools[0].name, 'advisor');
  // Die Kosten rechnen Fable mit. Erste Antwort: Opus 1000·4 + 2000·0,2 + 500·20
  // = 14.400 µ$, Fable 3000·8 + 800·40 = 56.000 µ$; zweite nur Opus 14.400 µ$.
  // Zusammen 84.800 µ$ ≈ 0,08 $ (ohne Fable wären es 0,03 $).
  await seite.click('.leiste-fuss [data-act=einstellungen]');
  assert.match(await seite.locator('#einstellungen').innerText(), /auf diesem Gerät: 0,08[\s ]\$/);
  assert.deepEqual(fehler, []);
  await kontext.close();
});

test('Frage ohne Antwort: Hinweis nach dem Neuladen, und nach dem Hintergrund wird nachgefragt', async () => {
  const { seite, kontext, fehler } = await neueSeite();
  await melde(seite, 'amy@test.de', 'geheim-amy');

  // Die App wird mitten in der Antwort neu geladen (so wie ein iPhone eine App im Hintergrund beendet)
  await frage(seite, 'Bitte langsam, dann neu laden');
  await seite.waitForSelector('#laufend .md:has-text("Wort3")');
  await seite.reload();
  await seite.click('.eintrag-knopf:has-text("Bitte langsam, dann neu laden")');
  await seite.waitForSelector('.hinweis.fehler:has-text("Darauf ist keine Antwort angekommen.")');
  gezaehlt = attrappe.anfragen.length;
  await seite.click('.hinweis button:has-text("Nochmal versuchen")');
  await warteAufAntwort(seite);
  assert.equal(await seite.locator('.von-claude').count(), 1);
  assert.equal(await seite.locator('.hinweis').count(), 0);

  // Die App geht in den Hintergrund, die Verbindung reißt ab – beim Zurückkommen fragt sie selbst nochmal
  const sichtbar = (versteckt) => seite.evaluate((v) => {
    Object.defineProperty(document, 'hidden', { value: v, configurable: true });
    Object.defineProperty(document, 'visibilityState', { value: v ? 'hidden' : 'visible', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  }, versteckt);
  await seite.click('.leiste .knopf-neu');
  await sichtbar(true);
  const vorher = attrappe.anfragen.length;
  // Das Handy kappt die Verbindung der App (nicht die des Servers): die erste Anfrage geht ins Leere
  await seite.route(konfig.funktionUrl, (r) => r.abort('connectionreset'), { times: 1 });
  await seite.fill('#frage', 'Bitte abreißen');
  await seite.press('#frage', 'Enter');
  await seite.waitForSelector('.hinweis:has-text("Die App war im Hintergrund")');
  assert.equal(attrappe.anfragen.length, vorher);
  gezaehlt = attrappe.anfragen.length;
  await sichtbar(false);
  await warteAufAntwort(seite);
  assert.equal(attrappe.anfragen.length, vorher + 1);
  assert.match(await seite.locator('.von-claude .md').last().innerText(), /Du hast gefragt: Bitte abreißen/);
  assert.equal(await seite.locator('.hinweis').count(), 0);

  // Das Gerät meldet dem Protokoll, was passiert ist (21.12.2026), ohne Inhalte
  const app = () => attrappe.protokoll.filter((z) => z.ereignis.startsWith('app:'));
  for (let i = 0; i < 50 && !app().some((z) => z.ereignis === 'app:fehler'); i++) await seite.waitForTimeout(50);
  const fehlerMeldung = app().find((z) => z.ereignis === 'app:fehler');
  assert.match(fehlerMeldung.detail, /text=Keine Verbindung.*war-versteckt=true.*live nach=\d+s/);
  assert.match(fehlerMeldung.fassung, /^\d+$/);
  assert.ok(!JSON.stringify(attrappe.protokoll).includes('Bitte abreißen'), 'kein Inhalt im Protokoll');

  assert.deepEqual(fehler, []);
  await kontext.close();
});

// Ein 1×1-PNG und ein winziges PDF, erfunden
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==', 'base64');
const PDF = Buffer.from('%PDF-1.4\n1 0 obj<</Type/Catalog>>endobj\ntrailer<</Root 1 0 R>>\n%%EOF\n');

test('Anhänge: Foto und PDF über ＋, entfernen, senden, nach dem Neuladen noch da', async () => {
  const { seite, kontext, fehler } = await neueSeite();
  await melde(seite, 'ich@test.de', 'geheim-ich');
  await seite.setInputFiles('#datei', [
    { name: 'urlaub.png', mimeType: 'image/png', buffer: PNG },
    { name: 'brief.pdf', mimeType: 'application/pdf', buffer: PDF },
    { name: 'film.mp4', mimeType: 'video/mp4', buffer: Buffer.from('x') },
  ]);
  await seite.waitForSelector('#anhang-reihe .anhang.pdf');
  assert.equal(await seite.locator('#anhang-reihe .anhang').count(), 2);
  assert.match(await seite.textContent('#anhang-fehler'), /Fotos, PDFs und Dateien zum Auswerten/);
  // Ein zweites Foto dazu und wieder weg
  await seite.setInputFiles('#datei', [{ name: 'weg.png', mimeType: 'image/png', buffer: PNG }]);
  await seite.waitForFunction(() => document.querySelectorAll('#anhang-reihe .anhang').length === 3);
  await seite.click('#anhang-reihe .anhang:nth-child(3) [data-act=anhang-weg]');
  assert.equal(await seite.locator('#anhang-reihe .anhang').count(), 2);

  await frage(seite, 'Was steht da drin?');
  await warteAufAntwort(seite);
  const inhalt = attrappe.anfragen.at(-1).koerper.messages.at(-1).content;
  assert.equal(inhalt.length, 3);
  assert.equal(inhalt[0].type, 'image');
  assert.equal(inhalt[0].source.media_type, 'image/jpeg');
  assert.equal(inhalt[1].type, 'document');
  assert.equal(inhalt[1].source.media_type, 'application/pdf');
  assert.equal(inhalt[1].title, 'brief.pdf');
  assert.equal(Buffer.from(inhalt[1].source.data, 'base64').toString(), PDF.toString());
  assert.deepEqual(inhalt[2], { type: 'text', text: 'Was steht da drin?' });
  assert.equal(await seite.locator('#anhang-reihe .anhang').count(), 0);

  await seite.reload();
  await seite.waitForSelector('.eintrag');
  await seite.click('.eintrag-knopf');
  await seite.waitForSelector('.von-mir .anhang.bild img');
  assert.match(await seite.textContent('.von-mir .anhang.pdf'), /brief\.pdf/);
  assert.match(await seite.textContent('.von-mir .blase'), /Was steht da drin\?/);
  assert.deepEqual(fehler, []);
  await kontext.close();
});

test('Anhänge: nur ein PDF ohne Text geht, der Titel ist der Dateiname; große Fotos werden verkleinert', async () => {
  const { seite, kontext, fehler } = await neueSeite();
  await melde(seite, 'ich@test.de', 'geheim-ich');
  await seite.setInputFiles('#datei', [{ name: 'rechnung.pdf', mimeType: 'application/pdf', buffer: PDF }]);
  await seite.waitForSelector('#anhang-reihe .anhang.pdf');
  gezaehlt = attrappe.anfragen.length;
  await seite.click('#senden');
  await warteAufAntwort(seite);
  const inhalt = attrappe.anfragen.at(-1).koerper.messages.at(-1).content;
  assert.equal(inhalt.length, 1);
  assert.equal(inhalt[0].type, 'document');
  assert.equal(await seite.textContent('#titel'), 'rechnung.pdf');

  // 4000×3000 Pixel werden 1568×1176, als JPEG
  const masse = await seite.evaluate(async () => {
    const { anhangLesen } = await import('./js/anhaenge.js');
    const c = document.createElement('canvas');
    c.width = 4000; c.height = 3000;
    c.getContext('2d').fillRect(0, 0, 10, 10);
    const blob = await new Promise((r) => c.toBlob(r, 'image/png'));
    const a = await anhangLesen(new File([blob], 'gross.png', { type: 'image/png' }));
    const bild = await createImageBitmap(await (await fetch(`data:${a.medienTyp};base64,${a.daten}`)).blob());
    return [a.medienTyp, bild.width, bild.height];
  });
  assert.deepEqual(masse, ['image/jpeg', 1568, 1176]);
  assert.deepEqual(fehler, []);
  await kontext.close();
});

test('Modellwahl im Eingabefeld: gilt im offenen Gespräch ab der nächsten Frage', async () => {
  const { seite, kontext, fehler } = await neueSeite();
  await melde(seite, 'ich@test.de', 'geheim-ich');
  assert.match(await seite.textContent('#knopf-modell'), /Opus 5\.5/);
  await frage(seite, 'Erste Frage');
  await warteAufAntwort(seite);
  assert.equal(attrappe.anfragen.at(-1).koerper.model, 'claude-opus-5-5');

  await seite.click('#knopf-modell');
  await seite.waitForSelector('#modellmenue:not([hidden])');
  await seite.click('#modellmenue [data-wert=claude-sonnet-5-5]');
  await seite.click('#modellmenue [data-act=aufwand-umschalten]');
  await seite.click('#modellmenue [data-wert=high]');
  await seite.waitForSelector('#knopf-modell:has-text("Sonnet 5.5 · Hoch")');
  // Wie bei Claude: Titel, vier Modelle mit Claudes Texten, Weitere Modelle zum Aufklappen
  assert.equal(await seite.textContent('#modellmenue .menue-kopf-titel'), 'Modell');
  assert.deepEqual(await seite.$eval('#modellmenue .menue-karte', (k) => [...k.querySelectorAll('.menue-name')].map((x) => x.textContent)),
    ['Opus 5.5', 'Fable 5.2', 'Sonnet 5.5', 'Haiku 5.5']);
  assert.match(await seite.textContent('#modellmenue'), /Für deine schwierigsten Herausforderungen/);
  // Der Advisor ist ein Schalter, mit Sonnet 5.5 verfügbar
  assert.equal(await seite.locator('#modellmenue [data-act=advisor-umschalten]:not([disabled])').count(), 1);
  assert.equal(await seite.locator('#modellmenue [data-wert=claude-opus-5]').count(), 0);
  await seite.click('#modellmenue [data-act=weitere-umschalten]');
  await seite.click('#modellmenue [data-wert=claude-opus-5]');
  await seite.waitForSelector('#knopf-modell:has-text("Opus 5 · Hoch")');
  // Ultracode und Advisor gehen mit älteren Modellen nicht
  assert.equal(await seite.locator('#modellmenue [data-act=ultracode-umschalten][disabled]').count(), 1);
  assert.equal(await seite.locator('#modellmenue [data-act=advisor-umschalten][disabled]').count(), 1);
  await seite.click('#modellmenue [data-wert=claude-sonnet-5-5]');
  await seite.waitForSelector('#knopf-modell:has-text("Sonnet 5.5 · Hoch")');
  assert.equal(await seite.locator('#modellmenue [data-act=ultracode-umschalten][disabled]').count(), 0);
  // Ein Klick daneben schließt das Menü
  await seite.click('#verlauf');
  assert.equal(await seite.locator('#modellmenue[hidden]').count(), 1);

  await frage(seite, 'Zweite Frage');
  await warteAufAntwort(seite);
  const k = attrappe.anfragen.at(-1).koerper;
  assert.equal(k.model, 'claude-sonnet-5-5');
  assert.deepEqual(k.output_config, { effort: 'high' });
  assert.equal(k.messages.length, 3);
  assert.ok(!k.tools.some((w) => w.name === 'advisor'), 'ohne Schalter kein Advisor');

  // Advisor an: ab der nächsten Frage fragt Sonnet bei Schwierigem Fable 5.2
  await seite.click('#knopf-modell');
  await seite.click('#modellmenue [data-act=advisor-umschalten]');
  await seite.waitForSelector('#modellmenue [data-act=advisor-umschalten][aria-checked=true]');
  await seite.click('#verlauf');
  await frage(seite, 'Dritte Frage');
  await warteAufAntwort(seite);
  const k3 = attrappe.anfragen.at(-1).koerper;
  assert.deepEqual(k3.tools.find((w) => w.name === 'advisor'), {
    type: 'advisor_20260301', name: 'advisor', model: 'claude-fable-5-2', caching: { type: 'ephemeral', ttl: '5m' },
  });
  assert.match(k3.system[0].text, /Berater, das Werkzeug advisor/);
  assert.deepEqual(fehler, []);
  await kontext.close();
});

test('Seitenleiste wie bei Claude: Gruppe „Heute“, Suche im Text, Umbenennen', async () => {
  const { seite, kontext, fehler } = await neueSeite();
  await melde(seite, 'ich@test.de', 'geheim-ich');
  await frage(seite, 'Rezept für Linsensuppe');
  await warteAufAntwort(seite);
  await seite.click('.leiste .knopf-neu');
  await frage(seite, 'Urlaub in Norwegen planen');
  await warteAufAntwort(seite);
  assert.equal(await seite.textContent('.liste-gruppe'), 'Heute');

  // Die Suche findet auch Text in den Antworten („Du hast gefragt: …“)
  await seite.fill('#suche', 'linsen');
  await seite.waitForFunction(() => document.querySelectorAll('.eintrag').length === 1);
  assert.match(await seite.textContent('.eintrag'), /Linsensuppe/);
  await seite.fill('#suche', 'gibtsnicht');
  await seite.waitForSelector('.liste-leer:has-text("Nichts gefunden")');
  await seite.fill('#suche', '');
  await seite.waitForFunction(() => document.querySelectorAll('.eintrag').length === 2);

  // Umbenennen über den Stift, mit Enter
  await seite.hover('.eintrag:has-text("Linsensuppe")');
  await seite.click('.eintrag:has-text("Linsensuppe") [data-act=umbenennen]');
  await seite.fill('#umbenennen', 'Suppe für Sonntag');
  await seite.press('#umbenennen', 'Enter');
  await seite.waitForSelector('.eintrag:has-text("Suppe für Sonntag")');
  // Escape bricht ab
  await seite.click('.eintrag:has-text("Norwegen") [data-act=umbenennen]');
  await seite.fill('#umbenennen', 'verworfen');
  await seite.press('#umbenennen', 'Escape');
  await seite.waitForSelector('.eintrag:has-text("Norwegen")');
  await seite.reload();
  await seite.waitForSelector('.eintrag:has-text("Suppe für Sonntag")');
  assert.deepEqual(fehler, []);
  await kontext.close();
});

test('Bearbeiten und neu erzeugen: neue Version, die alte bleibt hinter ‹ ›', async () => {
  const { seite, kontext, fehler } = await neueSeite();
  await melde(seite, 'ich@test.de', 'geheim-ich');
  await frage(seite, 'Erste Fassung');
  await warteAufAntwort(seite);
  await frage(seite, 'Noch was');
  await warteAufAntwort(seite);

  // Die erste Frage bearbeiten: Der Rest danach fällt in dieser Version weg
  await seite.hover('.von-mir >> nth=0');
  await seite.click('.von-mir >> nth=0 >> [data-act=bearbeite]');
  await seite.fill('#bearbeitet', 'Zweite Fassung');
  gezaehlt = attrappe.anfragen.length;
  await seite.click('[data-act=bearbeiten-senden]');
  await warteAufAntwort(seite);
  let k = attrappe.anfragen.at(-1).koerper;
  assert.equal(k.messages.length, 1);
  assert.equal(k.messages[0].content, 'Zweite Fassung');
  assert.equal(await seite.locator('.von-mir').count(), 1);
  assert.match(await seite.textContent('.von-mir .versionen'), /2 \/ 2/);

  // Zurück zur ersten Version: Das ganze alte Gespräch ist wieder da
  await seite.click('.von-mir [data-act=version][aria-label="Vorige Version"]');
  await seite.waitForFunction(() => document.querySelectorAll('.von-mir').length === 2);
  assert.match(await seite.textContent('.von-mir .blase'), /Erste Fassung/);
  assert.match(await seite.textContent('.von-mir .versionen'), /1 \/ 2/);

  // Die letzte Antwort neu erzeugen: gleiche Fragen, neue Antwort, zwei Versionen
  gezaehlt = attrappe.anfragen.length;
  await seite.locator('.von-claude [data-act=neu-erzeugen]').last().click();
  await warteAufAntwort(seite);
  k = attrappe.anfragen.at(-1).koerper;
  assert.equal(k.messages.length, 3);
  assert.equal(k.messages.at(-1).content, 'Noch was');
  assert.match(await seite.locator('.von-claude .versionen').last().textContent(), /2 \/ 2/);

  // Nach dem Neuladen ist alles noch da
  await seite.reload();
  await seite.waitForSelector('.eintrag');
  await seite.click('.eintrag-knopf');
  await seite.waitForSelector('.von-claude .versionen');
  assert.match(await seite.locator('.von-claude .versionen').last().textContent(), /2 \/ 2/);
  assert.match(await seite.textContent('.von-mir .versionen'), /1 \/ 2/);
  assert.deepEqual(fehler, []);
  await kontext.close();
});

test('Gedanken: Claudes Zusammenfassung zum Aufklappen, auch nach dem Neuladen', async () => {
  const { seite, kontext, fehler } = await neueSeite();
  await melde(seite, 'ich@test.de', 'geheim-ich');
  await frage(seite, 'Zeig mir deine Gedanken');
  await warteAufAntwort(seite);
  assert.equal(attrappe.anfragen.at(-1).koerper.thinking.display, 'summarized');
  await seite.waitForSelector('.von-claude details.gedanken');
  assert.equal(await seite.locator('.von-claude details.gedanken[open]').count(), 0);
  await seite.click('.von-claude details.gedanken summary');
  await seite.waitForSelector('.gedanken-text strong:has-text("was gemeint ist")');
  // Ohne Gedanken kein leerer Kasten
  await frage(seite, 'Einfach so');
  await warteAufAntwort(seite);
  assert.equal(await seite.locator('.von-claude details.gedanken').count(), 1);
  await seite.reload();
  await seite.waitForSelector('.eintrag');
  await seite.click('.eintrag-knopf');
  await seite.waitForSelector('.von-claude details.gedanken');
  assert.deepEqual(fehler, []);
  await kontext.close();
});

test('Ultracode: Schalter im Modellmenü, Hinweis mit den Helfern unter der Antwort', async () => {
  const { seite, kontext, fehler } = await neueSeite();
  await melde(seite, 'amy@test.de', 'geheim-amy');
  await seite.click('#knopf-modell');
  // Wie bei Claude: Haken am gewählten Modell, Aufwand zum Aufklappen
  await seite.waitForSelector('#modellmenue .menue-punkt.an .haken');
  assert.equal(await seite.locator('#modellmenue [data-act=waehle-aufwand]').count(), 0);
  await seite.click('#modellmenue [data-act=aufwand-umschalten]');
  await seite.click('#modellmenue [data-act=waehle-aufwand][data-wert=high]');
  await seite.waitForSelector('#modellmenue .menue-wert:has-text("Hoch")');
  await seite.click('#modellmenue [data-act=ultracode-umschalten]');
  await seite.waitForSelector('#modellmenue [data-act=ultracode-umschalten][aria-checked=true]');
  await seite.click('#frage');
  await frage(seite, 'Vergleiche Äpfel und Birnen');
  await warteAufAntwort(seite);
  await seite.waitForSelector('.helfer-hinweis summary:has-text("mit 2 Helfern")');
  const haupt = attrappe.anfragen.filter((a) => !/Helfer in einem Team/.test(a.koerper.system)).at(-1).koerper;
  assert.ok(haupt.tools.some((t) => t.name === 'helfer'));
  assert.equal(haupt.output_config.effort, 'high');
  assert.deepEqual(fehler, []);
  await kontext.close();
});

test('Websuche: Status beim Suchen, Quellen unter der Antwort, Schalter unter ＋', async () => {
  const { seite, kontext, fehler } = await neueSeite();
  await melde(seite, 'ich@test.de', 'geheim-ich');
  await seite.waitForSelector('#chip-websuche:not([hidden])');
  await frage(seite, 'Was ist aktuell los?');
  await warteAufAntwort(seite);
  const k = attrappe.anfragen.at(-1).koerper;
  assert.ok(k.tools.some((t) => t.name === 'web_search'));
  await seite.waitForSelector('.von-claude .quellen a.quelle[href="https://beispiel.de/nachrichten"]');
  assert.equal(await seite.locator('.von-claude .quelle').count(), 1);
  assert.match(await seite.textContent('.quelle'), /beispiel\.de/);
  assert.equal(await seite.getAttribute('.quelle', 'rel'), 'noopener noreferrer');

  // Ausschalten gilt im Gespräch ab der nächsten Frage
  await seite.click('#knopf-plus');
  await seite.click('#plusmenue [data-act=websuche-umschalten]');
  await seite.waitForSelector('#plusmenue [data-act=websuche-umschalten][aria-checked=false]');
  await seite.waitForSelector('#chip-websuche[hidden]', { state: 'attached' });
  await seite.click('#verlauf');
  await frage(seite, 'Und jetzt aktuell ohne Suche?');
  await warteAufAntwort(seite);
  assert.equal(attrappe.anfragen.at(-1).koerper.tools.some((t) => t.name === 'web_search'), false);
  assert.equal(await seite.locator('.von-claude .quellen').count(), 1);
  // Gilt auch für neue Gespräche, nach dem Neuladen
  await seite.reload();
  await seite.waitForSelector('#chip-websuche[hidden]', { state: 'attached' });
  // Über ＋ geht es auch zu den Dateien
  await seite.click('#knopf-plus');
  const auswahl = seite.waitForEvent('filechooser');
  await seite.click('#plusmenue [data-act=anhang]');
  await auswahl;
  assert.equal(await seite.locator('#plusmenue[hidden]').count(), 1);
  assert.deepEqual(fehler, []);
  await kontext.close();
});

test('Code ausführen: Tabelle anhängen, Code und Diagramm in der Antwort, Umgebung beim nächsten Mal, Schalter unter ＋', async () => {
  const { seite, kontext, fehler } = await neueSeite();
  await melde(seite, 'ich@test.de', 'geheim-ich');
  await seite.setInputFiles('#datei', [{ name: 'ausgaben.csv', mimeType: 'text/csv', buffer: Buffer.from('monat,euro\nJan,120\n') }]);
  await seite.waitForSelector('#anhang-reihe .anhang.datei:has-text("ausgaben.csv")');
  await seite.waitForSelector('#anhang-reihe .anhang.datei:not(:has-text("lädt hoch"))');
  assert.match(await seite.textContent('#anhang-reihe .anhang.datei .pdf-zeichen'), /CSV/);
  const fileId = attrappe.hochgeladen.at(-1).id;

  await frage(seite, 'Rechne die Summe aus');
  await warteAufAntwort(seite);
  const k = attrappe.anfragen.at(-1).koerper;
  assert.deepEqual(k.messages.at(-1).content[0], { type: 'container_upload', file_id: fileId });
  assert.ok(k.tools.some((t) => t.name === 'code_execution'));
  await seite.waitForSelector('.von-mir .anhang.datei:has-text("ausgaben.csv")');
  // Der Code steht zum Aufklappen da, das Diagramm gleich darunter
  await seite.waitForSelector('.von-claude .code-hinweis summary:has-text("Code ausgeführt")');
  await seite.click('.von-claude .code-hinweis summary');
  assert.match(await seite.textContent('.code-hinweis'), /print\(6\*7\)/);
  assert.match(await seite.textContent('.code-hinweis .code-ausgabe'), /42/);
  await seite.waitForSelector('.von-claude .code-bild img[src^="data:image/png;base64,"]');
  // Am Handy läuft der Code im Kasten seitlich, nicht die ganze Seite
  await seite.setViewportSize({ width: 360, height: 700 });
  assert.ok(await seite.evaluate(() => document.documentElement.scrollWidth <= 360));
  if (process.env.BILD) await seite.screenshot({ path: `${process.env.BILD}/code.png` });
  await seite.setViewportSize({ width: 1100, height: 800 });

  // Nach dem Neuladen noch da, und die nächste Frage nutzt dieselbe Umgebung
  await seite.reload();
  await seite.click('.eintrag-knopf:has-text("Rechne die Summe aus")');
  await seite.waitForSelector('.von-claude .code-bild img');
  await frage(seite, 'Und noch einmal?');
  await warteAufAntwort(seite);
  assert.equal(attrappe.anfragen.at(-1).koerper.container, 'container_test1');

  // Ausschalten unter ＋
  await seite.click('#knopf-plus');
  await seite.click('#plusmenue [data-act=code-umschalten]');
  await seite.waitForSelector('#plusmenue [data-act=code-umschalten][aria-checked=false]');
  await seite.click('#verlauf');
  await seite.locator('[data-act=neu]:visible').first().click();
  await frage(seite, 'Rechne ohne Code');
  await warteAufAntwort(seite);
  assert.equal(attrappe.anfragen.at(-1).koerper.tools.some((t) => t.name === 'code_execution'), false);
  assert.equal(await seite.locator('.code-hinweis').count(), 0);
  assert.deepEqual(fehler, []);
  await kontext.close();
});

test('Gedächtnis: „Merk dir“ speichert, neue Gespräche wissen es, in den Einstellungen vergessen', async () => {
  const { seite, kontext, fehler } = await neueSeite();
  await melde(seite, 'ich@test.de', 'geheim-ich');
  await frage(seite, 'Merk dir, ich heiße Tobi');
  for (let i = 0; i < 200 && attrappe.anfragen.length < gezaehlt + 2; i++) await seite.waitForTimeout(25);
  await warteAufAntwort(seite);
  // Eine Antwort, auch wenn es zwei Anfragen waren; der Hinweis „Gemerkt“ steht drin
  await seite.waitForSelector('.gemerkt:has-text("ich heiße Tobi")');
  assert.equal(await seite.locator('.von-mir').count(), 1);
  assert.equal(await seite.locator('.von-claude:not(.zwischen) [data-act=neu-erzeugen]').count(), 1);

  // Ein neues Gespräch bekommt die Erinnerung mit
  await seite.click('.leiste .knopf-neu');
  await frage(seite, 'Wie heiße ich?');
  await warteAufAntwort(seite);
  assert.deepEqual(attrappe.anfragen.at(-1).koerper.system[0].text.match(/<erinnerungen>\n(.*)\n<\/erinnerungen>/)[1], '- ich heiße Tobi');

  // In den Einstellungen sehen und vergessen
  await seite.click('.leiste-fuss [data-act=einstellungen]');
  await seite.waitForSelector('#gedaechtnis-liste li:has-text("ich heiße Tobi")');
  await seite.click('#gedaechtnis-liste [data-act=vergiss]');
  await seite.waitForSelector('#gedaechtnis-liste:has-text("Noch nichts gemerkt")');
  // Gedächtnis aus: keine Erinnerungen, kein Werkzeug
  await seite.uncheck('#gedaechtnis-an');
  await seite.click('#einstellungen button[value=zu]');
  await seite.click('.leiste .knopf-neu');
  await frage(seite, 'Noch eine Frage');
  await warteAufAntwort(seite);
  assert.equal(attrappe.anfragen.at(-1).koerper.tools.some((t) => t.name === 'erinnerung'), false);
  assert.deepEqual(fehler, []);
  await kontext.close();
});

test('Artefakte: Karte im Gespräch, Ansicht geht von selbst auf, Webseite abgeschottet, Kopieren', async () => {
  const { seite, kontext, fehler } = await neueSeite();
  await melde(seite, 'ich@test.de', 'geheim-ich');
  await frage(seite, 'Schreib mir einen Brief');
  for (let i = 0; i < 200 && attrappe.anfragen.length < gezaehlt + 2; i++) await seite.waitForTimeout(25);
  await warteAufAntwort(seite);
  await seite.waitForSelector('#artefakt:not([hidden]) .artefakt-dokument strong:has-text("bitte")');
  assert.match(await seite.textContent('.artefakt-karte'), /Brief an die Hausverwaltung/);
  await kontext.grantPermissions(['clipboard-read', 'clipboard-write']);
  await seite.click('#artefakt [data-act=artefakt-kopieren]');
  assert.match(await seite.evaluate(() => navigator.clipboard.readText()), /^# Brief/);
  await seite.click('#artefakt [data-act=artefakt-zu]');
  assert.equal(await seite.locator('#artefakt[hidden]').count(), 1);
  await seite.click('.artefakt-karte');
  await seite.waitForSelector('#artefakt:not([hidden])');

  // Eine kleine Webseite läuft im abgeschotteten Rahmen
  await frage(seite, 'Und eine Webseite dazu');
  for (let i = 0; i < 200 && attrappe.anfragen.length < gezaehlt + 2; i++) await seite.waitForTimeout(25);
  await warteAufAntwort(seite);
  const rahmen = await seite.waitForSelector('#artefakt iframe.artefakt-rahmen');
  assert.equal(await rahmen.getAttribute('sandbox'), 'allow-scripts allow-forms allow-modals');
  const innen = await rahmen.contentFrame();
  await innen.click('#k');
  await innen.waitForSelector('#k:has-text("1")');
  assert.deepEqual(fehler, []);
  await kontext.close();
});

test('Projekte: anlegen, Anweisungen und Dateien, Gespräch im Projekt bekommt sie mit', async () => {
  const { seite, kontext, fehler } = await neueSeite();
  await melde(seite, 'ich@test.de', 'geheim-ich');
  await seite.click('.leiste [data-act=projekte]');
  await seite.waitForSelector('.bereich h2:has-text("Projekte")');
  await seite.waitForSelector('.bereich-leer:has-text("Erstelle dein erstes Projekt")');
  await seite.click('[data-act=projekt-erstellen]');
  await seite.fill('#projekt-name', 'Wohnung');
  await seite.press('#projekt-name', 'Enter');
  await seite.waitForSelector('#projekt-titel');
  await seite.fill('#projekt-anweisungen', 'Immer höflich, aber bestimmt.');
  await seite.locator('#projekt-anweisungen').blur();
  await seite.setInputFiles('#projekt-datei', [
    { name: 'mietvertrag.pdf', mimeType: 'application/pdf', buffer: PDF },
    { name: 'notizen.md', mimeType: 'text/markdown', buffer: Buffer.from('# Notizen\nHeizung kaputt seit Montag') },
  ]);
  await seite.waitForFunction(() => document.querySelectorAll('.projekt-dateien .anhang').length === 2);

  await frage(seite, 'Was steht in meinen Notizen?');
  await warteAufAntwort(seite);
  const k = attrappe.anfragen.at(-1).koerper;
  assert.match(k.system[0].text, /Projekt „Wohnung“/);
  assert.match(k.system[0].text, /Immer höflich, aber bestimmt\./);
  const erste = k.messages[0].content;
  assert.deepEqual(erste.map((b) => b.type), ['document', 'document', 'text']);
  assert.equal(erste[1].source.type, 'text');
  assert.match(erste[1].source.data, /Heizung kaputt/);
  // Im Gespräch sieht man die Projektdateien nicht als eigene Anhänge
  assert.equal(await seite.locator('.von-mir .anhang').count(), 0);
  assert.match(await seite.textContent('#titel'), /^Wohnung › /);

  // Das Gespräch steht auf der Projektseite, auch nach dem Neuladen
  await seite.reload();
  await seite.waitForSelector('.eintrag');
  await seite.click('.leiste [data-act=projekte]');
  await seite.click('.projekt-karte:has-text("Wohnung")');
  await seite.waitForSelector('.projekt-gespraech:has-text("Was steht in meinen Notizen")');
  assert.equal(await seite.inputValue('#projekt-anweisungen'), 'Immer höflich, aber bestimmt.');
  assert.deepEqual(fehler, []);
  await kontext.close();
});

test('Modell und Aufwand wählen: gilt für neue Gespräche, das laufende bleibt', async () => {
  const { seite, kontext, fehler } = await neueSeite();
  await melde(seite, 'ich@test.de', 'geheim-ich');
  await frage(seite, 'Erstes Gespräch');
  await warteAufAntwort(seite);
  assert.equal(attrappe.anfragen.at(-1).koerper.model, 'claude-opus-5-5');

  await seite.click('.leiste-fuss [data-act=einstellungen]');
  assert.equal(await seite.inputValue('#wahl-modell'), 'claude-opus-5-5');
  assert.equal(await seite.inputValue('#wahl-aufwand'), 'medium');
  await seite.selectOption('#wahl-modell', 'claude-fable-5-2');
  await seite.selectOption('#wahl-aufwand', 'high');
  await seite.waitForSelector('#wahl-modell-text:has-text("schwierigsten Herausforderungen")');
  await seite.click('#einstellungen button[value=zu]');

  // Das laufende Gespräch bleibt bei Opus
  await frage(seite, 'Weiter im ersten');
  await warteAufAntwort(seite);
  assert.equal(attrappe.anfragen.at(-1).koerper.model, 'claude-opus-5-5');
  assert.deepEqual(attrappe.anfragen.at(-1).koerper.output_config, { effort: 'medium' });

  // Ein neues Gespräch nimmt die Wahl, auch nach dem Neuladen
  await seite.reload();
  await seite.waitForSelector('.eintrag');
  await seite.click('.leiste .knopf-neu');
  await frage(seite, 'Neues mit Fable');
  await warteAufAntwort(seite);
  const k = attrappe.anfragen.at(-1).koerper;
  assert.equal(k.model, 'claude-fable-5-2');
  assert.deepEqual(k.output_config, { effort: 'high' });
  assert.ok(!k.tools.some((t) => t.type === 'advisor_20260301'), 'Fable ohne Berater');

  assert.deepEqual(fehler, []);
  await kontext.close();
});

/* Am Handy macht Enter eine neue Zeile; abgeschickt wird mit ↑ */
async function frageAmHandy(seite, text) {
  gezaehlt = attrappe.anfragen.length;
  await seite.fill('#frage', text);
  await seite.click('#senden');
}

test('Wie die Claude-App (27.12.2026): Leiste unten, Startseite, Inkognito, Artefakte, Suche, Sprachknopf', async () => {
  const { seite, kontext, fehler } = await neueSeite({ viewport: { width: 412, height: 860 }, hasTouch: true, isMobile: true });
  await melde(seite, 'amy@test.de', 'geheim-amy');
  if (await seite.locator('#neuigkeit[open]').count()) await seite.click('#neuigkeit button[value=ok]');
  // Unten Chats, Projekte, Code, Artefakte; Chats ist gewählt
  assert.deepEqual(await seite.$$eval('#tabs .tab', (t) => t.map((x) => x.getAttribute('aria-label'))), ['Chats', 'Projekte', 'Code', 'Artefakte']);
  assert.equal(await seite.getAttribute('#tabs [data-tab=chats]', 'aria-current'), 'page');
  assert.ok(await seite.isVisible('#tabs'));
  // Leeres Feld: rechts der Sprachmodus (wenn der Browser zuhören kann), mit Text ↑
  const hoeren = await seite.evaluate(() => Boolean(globalThis.SpeechRecognition || globalThis.webkitSpeechRecognition));
  assert.equal(await seite.getAttribute('#senden', 'aria-label'), hoeren ? 'Sprachmodus' : 'Senden');
  assert.equal(await seite.locator('#knopf-diktat').count(), hoeren ? 1 : 0);
  await seite.fill('#frage', 'x');
  assert.equal(await seite.getAttribute('#senden', 'aria-label'), 'Senden');
  await seite.fill('#frage', '');
  // Schnee nur im Winter, abschaltbar
  if ([11, 0, 1].includes(new Date().getMonth())) {
    assert.equal(await seite.locator('canvas.schnee').count(), 1);
    await seite.click('[data-act=schnee-umschalten]');
    await seite.waitForSelector('canvas.schnee', { state: 'detached' });
  } else {
    assert.equal(await seite.locator('[data-act=schnee-umschalten]').count(), 0);
  }

  // Inkognito: ohne Gedächtnis, nicht gespeichert, nicht in der Liste
  await seite.click('[data-act=inkognito-umschalten]');
  await seite.waitForSelector('.inkognito-start h2:has-text("Inkognito-Chat")');
  await frageAmHandy(seite, 'Ganz geheime Frage');
  await warteAufAntwort(seite);
  const ki = attrappe.anfragen.at(-1).koerper;
  assert.ok(!ki.tools.some((w) => w.name === 'erinnerung'), 'Inkognito ohne Gedächtnis');
  assert.equal(await seite.locator('.eintrag').count(), 0);
  assert.ok(await seite.evaluate(() => document.body.classList.contains('inkognito')));
  // Nach dem Neuladen ist er weg
  await seite.reload();
  await seite.waitForSelector('.leer.start');
  assert.equal(await seite.locator('.eintrag').count(), 0);
  assert.equal(await seite.locator('.inkognito-start').count(), 0);

  // Ein normaler Chat mit Artefakt; die Seite Artefakte zeigt es als Kachel
  await frageAmHandy(seite, 'Schreib einen Brief an die Hausverwaltung');
  await warteAufAntwort(seite);
  assert.ok(!await seite.isVisible('#tabs'), 'im Chat keine Leiste unten');
  // Das neue Artefakt geht von selbst auf; am Handy liegt es über dem Chat
  await seite.click('[data-act=artefakt-zu]');
  await seite.click('.kopf [data-act=neu]');
  await seite.click('#tabs [data-act=tab-artefakte]');
  await seite.waitForSelector('.bereich h2:has-text("Artefakte")');
  assert.equal(await seite.locator('.kachel').count(), 1);
  assert.match(await seite.textContent('.kachel'), /Brief an die Hausverwaltung/);
  await seite.click('.kachel');
  await seite.waitForSelector('#artefakt:not([hidden]) .artefakt-titel:has-text("Brief an die Hausverwaltung")');
  await seite.click('[data-act=artefakt-zu]');
  // „Neues Artefakt“ unten auf der Seite
  await seite.click('.kopf [data-act=neu]');
  await seite.click('#tabs [data-act=tab-artefakte]');
  assert.equal(await seite.getAttribute('#frage', 'placeholder'), 'Neues Artefakt');
  gezaehlt = attrappe.anfragen.length;
  await seite.fill('#frage', 'Ein Wochenplan');
  await seite.click('#senden');
  await warteAufAntwort(seite);
  assert.deepEqual(attrappe.anfragen.at(-1).koerper.messages.at(-1), { role: 'user', content: 'Erstelle dafür ein Artefakt: Ein Wochenplan' });

  // Suche: eigene Seite, Treffer öffnet den Chat
  await seite.click('.kopf [data-act=neu]');
  await seite.click('[data-act=suche-oeffnen]');
  await seite.fill('#suche-seite', 'hausverwaltung');
  await seite.waitForSelector('.such-treffer');
  assert.equal(await seite.locator('.such-treffer').count(), 1);
  await seite.click('.such-treffer');
  await seite.waitForSelector('.von-mir .blase:has-text("Schreib einen Brief an die Hausverwaltung")');

  // Der Name in der Begrüßung lässt sich ändern
  await seite.click('[data-act=leiste]');
  await seite.click('.leiste-fuss [data-act=einstellungen]');
  await seite.fill('#name', 'Ames');
  await seite.click('[data-act=ueber-mich-speichern]');
  await seite.click('#einstellungen [value=zu]');
  await seite.click('.kopf [data-act=neu]');
  await seite.waitForSelector('.leer h2.gruss:has-text("Ames")');
  assert.deepEqual(fehler, []);
  await kontext.close();
});

test('Neuigkeit: einmal nach dem Öffnen, „Los geht’s“ schließt es, danach nicht wieder', async () => {
  const { seite, kontext, fehler } = await neueSeite();
  await melde(seite, 'ich@test.de', 'geheim-ich');
  // Wer gerade die Einführung hatte, bekommt das Fenster nicht
  assert.equal(await seite.locator('#neuigkeit[open]').count(), 0);

  // So, als hätte jemand die App schon vor der Neuigkeit benutzt (erst warten, bis sie vermerkt ist)
  await seite.waitForFunction(() => new Promise((gut) => {
    const a = indexedDB.open('fragmal');
    a.onsuccess = () => {
      const r = a.result.transaction('einstellungen').objectStore('einstellungen').getAllKeys();
      r.onsuccess = () => { a.result.close(); gut(r.result.some((k) => String(k).endsWith(':neuigkeit'))); };
    };
  }));
  // Wer die vorige Neuigkeit schon kennt, sieht nur die neue
  await seite.evaluate(() => new Promise((gut, schlecht) => {
    const a = indexedDB.open('fragmal');
    a.onerror = () => schlecht(a.error);
    a.onsuccess = () => {
      const t = a.result.transaction('einstellungen', 'readwrite');
      const s = t.objectStore('einstellungen');
      s.openCursor().onsuccess = (e) => {
        const c = e.target.result;
        if (!c) return;
        if (String(c.key).endsWith(':neuigkeit')) c.update('nutzung-1');
        c.continue();
      };
      t.oncomplete = () => { a.result.close(); gut(); };
    };
  }));
  await seite.reload();
  await seite.waitForSelector('#neuigkeit[open]:has-text("Keine Abbrüche mehr")');
  assert.doesNotMatch(await seite.locator('#neuigkeit').innerText(), /Uhrzeiten/);
  await seite.click('#neuigkeit button[value=ok]');
  await seite.waitForSelector('#neuigkeit:not([open])', { state: 'attached' });

  // Wer beide nicht kennt, sieht beide
  await seite.evaluate(() => new Promise((gut, schlecht) => {
    const a = indexedDB.open('fragmal');
    a.onerror = () => schlecht(a.error);
    a.onsuccess = () => {
      const t = a.result.transaction('einstellungen', 'readwrite');
      const s = t.objectStore('einstellungen');
      s.openCursor().onsuccess = (e) => {
        const c = e.target.result;
        if (!c) return;
        if (String(c.key).endsWith(':neuigkeit')) c.delete();
        c.continue();
      };
      t.oncomplete = () => { a.result.close(); gut(); };
    };
  }));
  await seite.reload();
  await seite.waitForSelector('#neuigkeit[open]:has-text("Tobi sieht die Uhrzeiten")');
  assert.match(await seite.locator('#neuigkeit').innerText(), /nur die Uhrzeit/);
  assert.match(await seite.locator('#neuigkeit').innerText(), /Keine Abbrüche mehr.*im Hintergrund/s);
  await seite.click('#neuigkeit button[value=ok]');
  await seite.waitForSelector('#neuigkeit:not([open])', { state: 'attached' });
  await seite.click('.leiste-fuss [data-act=einstellungen]');
  await seite.waitForSelector('#einstellungen[open] #wahl-modell');
  assert.match(await seite.locator('#tobi-sieht').innerText(), /zu welchen Uhrzeiten.*nicht, was du schreibst/s);
  const angebot = await seite.$$eval('#wahl-modell option', (o) => o.map((x) => x.value));
  assert.deepEqual(angebot, ['claude-opus-5-5', 'claude-fable-5-2', 'claude-sonnet-5-5', 'claude-haiku-5-5', 'claude-opus-5', 'claude-sonnet-5', 'claude-opus-4-8']);
  await seite.selectOption('#wahl-modell', 'claude-sonnet-5-5');
  await seite.waitForSelector('#wahl-modell-text:has-text("Am effizientesten")');
  await seite.click('#einstellungen button[value=zu]');

  await seite.reload();
  await seite.waitForSelector('#verlauf > *');
  await seite.waitForTimeout(300);
  assert.equal(await seite.locator('#neuigkeit[open]').count(), 0);
  await frage(seite, 'Mit Sonnet');
  await warteAufAntwort(seite);
  assert.equal(attrappe.anfragen.at(-1).koerper.model, 'claude-sonnet-5-5');

  assert.deepEqual(fehler, []);
  await kontext.close();
});

test('API-Guthaben: Anzeige in Prozent in der Leiste und in den Einstellungen', async () => {
  const { seite, kontext, fehler } = await neueSeite();
  // So, als hätte die App diesen Monat schon 20 $ verbraucht
  attrappe.kosten.length = 0;
  attrappe.kosten.push({ nutzer: NUTZER['amy@test.de'].id, modell: 'claude-opus-5-5', usd: 5, zeit: new Date().toISOString() });
  attrappe.kosten.push({ app: 'boxenstopp', nutzer: '00000000-0000-0000-0000-000000000000', modell: 'claude-opus-5-5', usd: 15, zeit: new Date().toISOString() });
  await melde(seite, 'amy@test.de', 'geheim-amy');
  await seite.waitForSelector('#guthaben-leiste:has-text("20 % verbraucht")');
  assert.equal(await seite.getAttribute('#guthaben-leiste .guthaben-balken', 'aria-valuenow'), '20');
  await seite.click('.leiste-fuss [data-act=einstellungen]');
  await seite.waitForSelector('#guthaben-einst:has-text("20 %")');
  const text = await seite.textContent('#guthaben-einst');
  assert.match(text, /20,00\s\$ von 100,00\s\$/);
  assert.match(text, /davon Boxenstopp 15,00\s\$, Frag mal 5,00\s\$/);
  assert.deepEqual(fehler, []);
  await kontext.close();
});

test('Lebenszeichen (Fassung 23, 29.12.2026): Zurückkommen zählt, vorn alle fünf Minuten, ohne Netz gemerkt und nachgetragen', async () => {
  // Tobi: „Eigentlich hat sie die app eben benutzt“ – in seiner Übersicht stand der 27.12. Die App meldete sich
  // nur beim Laden der Seite; das iPhone hält sie aber im Speicher. Die Uhr steht eine Stunde zurück, damit die
  // vorgespulten Zeiten für die Funktion nicht in der Zukunft liegen.
  const start = Date.now() - 3_600_000;
  const { seite, kontext, fehler } = await neueSeite({ uhr: new Date(start) });
  const amy = NUTZER['amy@test.de'].id;
  const vorher = attrappe.nutzung.length;
  const offen = () => attrappe.nutzung.slice(vorher).filter((z) => z.art === 'offen' && z.nutzer === amy);
  const warte = (ms) => new Promise((r) => setTimeout(r, ms));
  const bis = async (n) => { for (let i = 0; i < 100 && offen().length < n; i++) await warte(50); return offen().length; };
  const sichtbar = (versteckt) => seite.evaluate((v) => {
    Object.defineProperty(document, 'hidden', { value: v, configurable: true });
    Object.defineProperty(document, 'visibilityState', { value: v ? 'hidden' : 'visible', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  }, versteckt);
  const tippen = () => seite.locator('#frage').press('Shift');
  const gemerkt = () => seite.evaluate((id) => new Promise((fertig) => {
    const auf = indexedDB.open('fragmal');
    auf.onsuccess = () => {
      const lesen = auf.result.transaction('einstellungen').objectStore('einstellungen').get(`${id}:besuche`);
      lesen.onsuccess = () => fertig(lesen.result || []);
    };
  }), amy);
  await melde(seite, 'amy@test.de', 'geheim-amy');
  assert.equal(await bis(1), 1, 'beim Laden der Seite: einmal');

  // Im Hintergrund meldet sie sich nicht – auch nicht nach einer Viertelstunde
  await sichtbar(true);
  await seite.clock.fastForward('15:00');
  await warte(400);
  assert.equal(offen().length, 1, 'im Hintergrund: nichts');
  // Wieder nach vorn geholt, ohne dass die Seite neu lädt: das zählt
  await sichtbar(false);
  assert.equal(await bis(2), 2, 'zurück aus dem Hintergrund: gemeldet');
  // Gleich noch einmal weg und zurück: dieselbe Zeit, keine zweite Zeile
  await sichtbar(true);
  await sichtbar(false);
  await warte(300);
  assert.equal(offen().length, 2, 'binnen zwei Minuten nicht doppelt');
  // Liegt sie nur offen da, ohne dass jemand tippt: nichts
  await seite.clock.fastForward('05:00');
  await warte(400);
  assert.equal(offen().length, 2, 'offen, aber unbenutzt: nichts');
  // Wird getippt oder geblättert: alle fünf Minuten
  await tippen();
  await seite.clock.fastForward('05:00');
  assert.equal(await bis(3), 3, 'bleibt sie vorn und wird benutzt, kommt nach fünf Minuten die nächste');

  // Ohne Netz: Die Funktion ist nicht zu erreichen – die App merkt sich die Zeiten
  const sperre = (r) => r.abort('internetdisconnected');
  await kontext.route(`${funktion.url}**`, sperre);
  await sichtbar(true);
  await seite.clock.fastForward('10:00');
  await sichtbar(false);
  await tippen();
  await seite.clock.fastForward('05:00');
  await warte(400);
  assert.equal(offen().length, 3, 'ohne Netz kommt nichts an');
  const zeiten = await gemerkt();
  assert.equal(zeiten.length, 2, `zwei Zeiten gemerkt (${JSON.stringify(zeiten)})`);
  assert.ok(zeiten.every((z) => Date.parse(z) > start && Date.parse(z) < Date.now()), 'mit der Uhrzeit des Geräts');
  // Das Guthaben bleibt stehen, statt zu verschwinden
  assert.equal(await seite.locator('#guthaben-leiste .guthaben').count(), 1, 'der letzte Stand des Guthabens bleibt');
  await kontext.unroute(`${funktion.url}**`, sperre);

  // Eine Antwort ohne Bestätigung (die Funktion vor Fassung 23, oder die Datenbank hakt): nichts wird vergessen
  let ohneBestaetigung = 0;
  const alteFunktion = (r) => {
    if (r.request().method() === 'POST') ohneBestaetigung++;
    return r.fulfill({
      status: 200,
      contentType: 'application/json',
      headers: { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' },
      body: JSON.stringify({ verfuegbar: false }),
    });
  };
  await kontext.route(`${funktion.url}**`, alteFunktion);
  await seite.evaluate(() => window.dispatchEvent(new Event('online')));
  for (let i = 0; i < 100 && !ohneBestaetigung; i++) await warte(50);
  assert.ok(ohneBestaetigung >= 1, 'mit „online“ wird gleich gesendet');
  await warte(300);
  assert.deepEqual(await gemerkt(), zeiten, 'ohne Bestätigung bleiben die gemerkten Zeiten');
  await kontext.unroute(`${funktion.url}**`, alteFunktion);

  // Wieder Netz, die echte Funktion: von selbst nachgetragen, nichts doppelt
  await seite.evaluate(() => window.dispatchEvent(new Event('online')));
  assert.equal(await bis(6), 6, 'mit „online“: jetzt und die zwei gemerkten Zeiten');
  const angekommen = offen().map((z) => z.zeit);
  assert.ok(zeiten.every((z) => angekommen.includes(z)), 'die gemerkten Zeiten kommen mit ihrer Uhrzeit an');
  for (let i = 0; i < 40 && (await gemerkt()).length; i++) await warte(50);
  assert.deepEqual(await gemerkt(), [], 'nach der Bestätigung ist nichts mehr gemerkt');
  await tippen();
  await seite.clock.fastForward('05:00');
  assert.equal(await bis(7), 7, 'danach wieder nur der Takt');
  await warte(300);
  assert.equal(offen().length, 7, 'nichts kommt doppelt an');

  assert.deepEqual(fehler, []);
  await kontext.close();
});

test('Neue Fassung kommt von selbst (Fassung 24, 29.12.2026): nachsehen beim Zurückkommen, neu laden nur, wenn nichts verloren geht, dasselbe Gespräch wieder auf', async () => {
  // Tobi: „Ja mach dass Frag mal sich selbst aktualisiert“ – das Handy hält die App im Speicher, Fassung 23 kam bei
  // Amy erst an, als sie die App ganz geschlossen hatte. Am Handy, wie bei ihr.
  const { seite, kontext, fehler } = await neueSeite({ viewport: { width: 412, height: 860 }, hasTouch: true, isMobile: true });
  const warte = (ms) => new Promise((r) => setTimeout(r, ms));
  const sichtbar = (versteckt) => seite.evaluate((v) => {
    Object.defineProperty(document, 'hidden', { value: v, configurable: true });
    Object.defineProperty(document, 'visibilityState', { value: v ? 'hidden' : 'visible', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  }, versteckt).catch(() => { /* die Seite lädt gerade neu */ });
  const laeuft = () => seite.evaluate(() => import(new URL('js/app.js', location.href).href).then((m) => m.FASSUNG));
  const alteSeite = () => seite.evaluate(() => window.alteSeite === true).catch(() => false);
  const markieren = () => seite.evaluate(() => { window.alteSeite = true; });
  const neueFassung = (nr) => {
    ersatz.set('/sw.js', (t) => t.replace(/const VERSION = 'v\d+';/, `const VERSION = 'v${nr}';`));
    ersatz.set('/js/app.js', (t) => t.replace(/export const FASSUNG = '\d+';/, `export const FASSUNG = '${nr}';`));
    ersatz.set('/index.html', (t) => t.replace(/fassung: 'v\d+'/, `fassung: 'v${nr}'`));
  };
  // Der neue Worker hat übernommen: sein Vorrat ist da, der alte gelöscht
  const uebernommen = async (nr) => {
    for (let i = 0; i < 200; i++) {
      const namen = await seite.evaluate(() => caches.keys()).catch(() => []);
      if (namen.includes(`fragmal-v${nr}`) && namen.filter((n) => n.startsWith('fragmal-')).length === 1) return true;
      await warte(50);
    }
    return false;
  };
  try {
    await melde(seite, 'amy@test.de', 'geheim-amy');
    if (await seite.locator('#neuigkeit[open]').count()) await seite.click('#neuigkeit button[value=ok]');
    // Wie auf dem Handy nach dem ersten Öffnen: Der Worker steuert die Seite schon beim Laden. Vor dem Neuladen
    // muss gespeichert sein, dass die Einführung gesehen ist – sonst käme sie noch einmal (so in der Prüfung
    // bei GitHub, wo der Rechner langsamer ist).
    const amy = NUTZER['amy@test.de'].id;
    const gespeichert = (name) => seite.evaluate(([id, n]) => new Promise((fertig) => {
      const auf = indexedDB.open('fragmal');
      auf.onsuccess = () => {
        const lesen = auf.result.transaction('einstellungen').objectStore('einstellungen').get(`${id}:${n}`);
        lesen.onsuccess = () => fertig(lesen.result ?? null);
      };
    }), [amy, name]);
    for (let i = 0; i < 200 && !((await gespeichert('eingefuehrt')) && (await gespeichert('neuigkeit'))); i++) await warte(50);
    assert.ok(await gespeichert('neuigkeit'), 'Einführung und Neuigkeit sind als gesehen gespeichert');
    await seite.evaluate(() => navigator.serviceWorker.ready.then(() => null));
    await seite.reload();
    await seite.waitForSelector('#frage');
    assert.ok(await seite.evaluate(() => Boolean(navigator.serviceWorker.controller)), 'der Worker steuert die Seite');
    const vorher = await laeuft();
    await frageAmHandy(seite, 'Bleibt das Gespräch offen?');
    await warteAufAntwort(seite);

    // Nach dem Laden sieht der Browser selbst einmal nach – das ist vorbei, bevor die neue Fassung kommt
    await warte(2500);
    // Eine neue Fassung ist draußen. Solange die App nur offen ist, merkt sie nichts davon
    neueFassung(998);
    await markieren();
    await seite.fill('#frage', 'halb getippt');
    await warte(1500);
    assert.ok(!(await seite.evaluate(() => caches.keys())).includes('fragmal-v998'), 'von selbst sieht der Browser nicht nach');
    // Amy holt die App nach vorn: Die App sieht nach, der neue Worker übernimmt – aber sie lädt nicht neu,
    // denn im Feld steht etwas Getipptes
    await sichtbar(true);
    await sichtbar(false);
    assert.ok(await uebernommen(998), 'beim Zurückkommen nachgesehen: der neue Worker hat übernommen');
    await warte(500);
    assert.ok(await alteSeite(), 'mit Getipptem im Feld wird nicht neu geladen');
    assert.equal(await seite.inputValue('#frage'), 'halb getippt');
    assert.equal(await laeuft(), vorher);
    // Das Feld ist wieder leer: Beim nächsten Wechsel (hier: in den Hintergrund) lädt sie neu
    await seite.fill('#frage', '');
    await warte(300);
    assert.ok(await alteSeite(), 'mitten im Lesen passiert nichts');
    await sichtbar(true);
    await seite.waitForFunction(() => window.alteSeite !== true && document.querySelector('#frage'));
    assert.equal(await laeuft(), '998', 'die neue Fassung läuft');
    // Dasselbe Gespräch ist wieder auf, nicht die Startseite
    await seite.waitForSelector('.von-claude .md:has-text("Bleibt das Gespräch offen?")');
    assert.equal(await seite.locator('.leer.start').count(), 0);

    // Ein Inkognito-Chat ist nirgends gespeichert: Solange er offen ist, wird nicht neu geladen
    await seite.click('.knopf-kreis[data-act=neu]');
    await seite.click('[data-act=inkognito-umschalten]');
    await seite.waitForSelector('.inkognito-start');
    await frageAmHandy(seite, 'Nur für jetzt');
    await warteAufAntwort(seite);
    await warte(2500);
    neueFassung(999);
    await markieren();
    await warte(1500);
    assert.ok(!(await seite.evaluate(() => caches.keys())).includes('fragmal-v999'), 'wieder: von selbst nicht');
    await sichtbar(true);
    await sichtbar(false);
    assert.ok(await uebernommen(999), 'wieder nachgesehen');
    await warte(500);
    assert.ok(await alteSeite(), 'ein offener Inkognito-Chat wird nicht weggeladen');
    await seite.waitForSelector('.von-claude .md:has-text("Nur für jetzt")');
    // Neuer Chat (Inkognito ist damit zu Ende), App kurz weg: jetzt lädt sie neu, auf die Startseite
    await seite.click('.knopf-kreis[data-act=neu]');
    await sichtbar(true);
    await seite.waitForFunction(() => window.alteSeite !== true && document.querySelector('#frage'));
    assert.equal(await laeuft(), '999');
    await seite.waitForSelector('.leer.start');
    // Nur einmal: danach bleibt die Seite stehen
    await markieren();
    await sichtbar(true);
    await sichtbar(false);
    await warte(600);
    assert.ok(await alteSeite(), 'ohne neue Fassung kein Neuladen');
    assert.deepEqual(fehler, []);
  } finally {
    ersatz.clear();
    await kontext.close();
  }
});

test('Neue Fassung mitten im Senden (Fassung 25, 31.12.2026): eine wartende Aufgabe startet genau einmal, eine Frage geht nicht verloren', async () => {
  // Seit Fassung 25 übernimmt eine neue Fassung meist kurz nach dem Öffnen – genau dann gehen auch Aufgaben hinaus, die
  // auf Netz gewartet haben. Lüde die App dabei neu, startete jede ein zweites Mal, und jede kostet Geld.
  const warte = (ms) => new Promise((r) => setTimeout(r, ms));
  const { seite: erste, kontext, fehler } = await neueSeite({ viewport: { width: 412, height: 860 }, hasTouch: true, isMobile: true });
  const neueFassung = (nr) => {
    ersatz.set('/sw.js', (t) => t.replace(/const VERSION = 'v\d+';/, `const VERSION = 'v${nr}';`));
    ersatz.set('/js/app.js', (t) => t.replace(/export const FASSUNG = '\d+';/, `export const FASSUNG = '${nr}';`));
    ersatz.set('/index.html', (t) => t.replace(/fassung: 'v\d+'/, `fassung: 'v${nr}'`));
  };
  const uebernommen = async (seite, nr) => {
    for (let i = 0; i < 200; i++) {
      const namen = await seite.evaluate(() => caches.keys()).catch(() => []);
      if (namen.filter((n) => n.startsWith('fragmal-')).join() === `fragmal-v${nr}`) return true;
      await warte(50);
    }
    return false;
  };
  const wegUndZurueck = (seite) => seite.evaluate(() => {
    for (const v of [true, false]) {
      Object.defineProperty(document, 'hidden', { value: v, configurable: true });
      document.dispatchEvent(new Event('visibilitychange'));
    }
  }).catch(() => { /* die Seite lädt gerade neu */ });
  const laeuft = (seite) => seite.evaluate(() => import(new URL('js/app.js', location.href).href).then((m) => m.FASSUNG));
  try {
    await melde(erste, 'amy@test.de', 'geheim-amy');
    if (await erste.locator('#neuigkeit[open]').count()) await erste.click('#neuigkeit button[value=ok]');
    await erste.evaluate(() => navigator.serviceWorker.ready.then(() => null));

    // Im Funkloch gestellt, dann die App zu
    await erste.click('#tabs [data-act=tab-code]');
    await erste.route(funktion.url, (r) => r.abort());
    await kontext.setOffline(true);
    await erste.fill('#frage', 'Nur einmal, bitte');
    await erste.click('#senden');
    await erste.waitForSelector('.code-karte:has-text("Wartet auf Netz")');
    const vorher = attrappe.agenten.sitzungen.size;
    // Erst weg von der App: Beim Schließen endet das nachgestellte Funkloch einen Moment früher als die Seite, und sie
    // schickte die Aufgabe noch selbst
    await erste.goto('about:blank');
    await erste.close();
    await kontext.setOffline(false);

    // Beim nächsten Öffnen ist Netz da. Die Funktion legt die Aufgabe an, ihre Antwort braucht einen Moment – und
    // in der Zeit übernimmt eine neue Fassung
    const seite = await kontext.newPage();
    seite.on('pageerror', (e) => fehler.push(String(e)));
    let gestartet = 0;
    let unterwegs = false;
    await seite.route(funktion.url, async (r) => {
      if (!/"aufgabe-start"/.test(r.request().postData() || '')) return r.continue();
      gestartet += 1;
      unterwegs = true;
      const antwort = await r.fetch();
      await warte(3000);
      unterwegs = false;
      return r.fulfill({ response: antwort }).catch(() => { /* die Seite ist schon weg */ });
    });
    await seite.goto(`${statisch.url}/`);
    await seite.waitForSelector('#frage');
    for (let i = 0; i < 100 && !gestartet; i++) await warte(20);
    neueFassung(996);
    await seite.evaluate(() => {
      window.alteSeite = true;
      navigator.serviceWorker.getRegistration().then((r) => r.update());
    });
    assert.ok(await uebernommen(seite, 996), 'die neue Fassung hat übernommen');
    await warte(300);
    assert.ok(unterwegs, 'die Aufgabe ist noch unterwegs');
    assert.ok(await seite.evaluate(() => window.alteSeite === true), 'solange lädt nichts neu');
    for (let i = 0; i < 200 && unterwegs; i++) await warte(25);
    await warte(500);
    await wegUndZurueck(seite);
    await seite.waitForFunction(() => window.alteSeite !== true && document.querySelector('#frage'));
    assert.equal(await laeuft(seite), '996', 'danach kommt sie');
    await warte(800);
    assert.deepEqual([gestartet, attrappe.agenten.sitzungen.size - vorher], [1, 1], 'die Aufgabe startet genau einmal');

    // Eine Frage wird gerade gespeichert (hier künstlich langsam), und eine neue Fassung übernimmt
    await seite.evaluate(() => {
      const echt = IDBObjectStore.prototype.put;
      IDBObjectStore.prototype.put = function langsam(...a) {
        const anfrage = echt.apply(this, a);
        const bis = performance.now() + 2000;
        const dreh = () => { if (performance.now() < bis) this.get('nichts').onsuccess = dreh; };
        if (this.name === 'gespraeche') dreh();
        return anfrage;
      };
      window.alteSeite = true;
    });
    neueFassung(997);
    await seite.fill('#frage', 'Kommt das an?');
    await seite.evaluate(() => { navigator.serviceWorker.getRegistration().then((r) => r.update()); });
    await seite.click('#senden');
    assert.ok(await uebernommen(seite, 997), 'die nächste Fassung hat übernommen');
    assert.equal(await seite.inputValue('#frage'), '', 'das Feld ist schon leer');
    await seite.waitForSelector('.von-claude .md:has-text("Kommt das an?")');
    assert.ok(await seite.evaluate(() => window.alteSeite === true), 'beim Speichern und Antworten lädt nichts neu');
    assert.deepEqual(fehler, []);
  } finally {
    ersatz.clear();
    await kontext.close();
    attrappe.tabellen.aufgaben.length = 0; // die Tests danach fangen im Bereich Code leer an
  }
});

test('Einführung am Rechner: ohne Home-Bildschirm-Seite', async () => {
  const { seite, kontext, fehler } = await neueSeite({ begruessen: true });
  await seite.waitForSelector('.einf');
  assert.equal(await seite.locator('.einf h2').innerText(), 'Hallo!');
  assert.equal(await seite.locator('.einf-punkte span').count(), 0);
  await seite.click('.einf button:has-text("Zur Anmeldung")');
  await seite.waitForSelector('#anmeldeform');
  assert.deepEqual(fehler, []);
  await kontext.close();
});

test('Menüs passen auch am Handy mit großer Schrift ganz auf den Bildschirm', async () => {
  const { seite, kontext, fehler } = await neueSeite({ viewport: { width: 360, height: 700 }, hasTouch: true, isMobile: true, colorScheme: 'dark' });
  await seite.addStyleTag({ content: 'html { font-size: 22px !important; }' });
  await melde(seite, 'amy@test.de', 'geheim-amy');
  assert.ok(await seite.evaluate(() => document.documentElement.scrollWidth) <= 360, 'Seite breiter als der Bildschirm');
  for (const knopf of ['#knopf-modell', '#knopf-plus']) {
    await seite.click(knopf);
    const menue = knopf === '#knopf-modell' ? '#modellmenue' : '#plusmenue';
    await seite.waitForSelector(`${menue}:not([hidden])`);
    const r = await seite.$eval(menue, (m) => m.getBoundingClientRect().toJSON());
    assert.ok(r.left >= 0 && r.right <= 360 && r.top >= 0 && r.bottom <= 700, `${menue}: ${JSON.stringify(r)}`);
    if (process.env.BILD) await seite.screenshot({ path: `${process.env.BILD}/${menue.slice(1)}.png` });
    // Am Handy liegt das Modellmenü als Blatt über allem; ein Tipp daneben schließt es
    // (oben zwischen dem Menüknopf und den Knöpfen rechts)
    await seite.mouse.click(102, 30);
    await seite.waitForSelector(`${menue}[hidden]`, { state: 'attached' });
  }
  assert.deepEqual(fehler, []);
  await kontext.close();
});

test('Erst live, dann im Hintergrund: übersteht Neustart, Werkzeuge, Stopp und Netzausfall (20./21.12.2026)', async () => {
  const { seite, kontext, fehler } = await neueSeite();
  await kontext.addInitScript(() => { globalThis.HINTERGRUND_TAKT_MS = 150; });
  await seite.reload();
  await melde(seite, 'amy@test.de', 'geheim-amy');
  await seite.click('#knopf-modell');
  await seite.click('#modellmenue [data-act=aufwand-umschalten]');
  // Die Texte sagen, dass es nach 2 Minuten im Hintergrund weitergeht
  assert.match(await seite.textContent('#modellmenue [data-wert=max]'), /länger als 2 Minuten.*im Hintergrund/);
  await seite.click('#modellmenue [data-act=waehle-aufwand][data-wert=max]');
  // Ultracode gibt es im Hintergrund nicht
  await seite.waitForSelector('#modellmenue [data-act=ultracode-umschalten][disabled]');
  await seite.click('#frage');

  const vorher = attrappe.stapel.size;
  // Eine kurze Antwort kommt auch mit „Maximal“ live, ohne Auftrag
  await seite.fill('#frage', 'Kurze Frage');
  await seite.press('#frage', 'Enter');
  await seite.waitForSelector('.von-claude:has-text("Du hast gefragt: Kurze Frage")');
  await seite.waitForSelector('#laufend', { state: 'detached' });
  assert.equal(attrappe.stapel.size, vorher);
  assert.deepEqual(attrappe.anfragen.at(-1).koerper.output_config, { effort: 'max' });

  // Dauert es zu lang: erst Live-Text, dann im Hintergrund, der Live-Text verschwindet
  const kostenVorher = attrappe.kosten.length;
  attrappe.steuerung.stapelRunden = 1000;
  await seite.fill('#frage', 'Fass mein Skript zusammen, endlos');
  await seite.press('#frage', 'Enter');
  await seite.waitForSelector('#laufend:has-text("Wort3")');
  await seite.waitForSelector('#laufend:has-text("arbeitet im Hintergrund")', { timeout: 15_000 });
  await seite.waitForSelector('#laufend:has-text("länger als 2 Minuten")');
  await seite.waitForSelector('#laufend:has-text("Du kannst die App solange schließen")');
  assert.doesNotMatch(await seite.textContent('#laufend'), /Wort3/);
  const live = attrappe.anfragen.at(-1);
  for (let i = 0; i < 40 && !live.abgebrochen; i++) await seite.waitForTimeout(50);
  assert.equal(live.abgebrochen, true, 'der Live-Teil wird abgebrochen');
  attrappe.steuerung.stapelRunden = 0;
  await seite.waitForSelector('.von-claude:has-text("Antwort aus dem Hintergrund")');
  await seite.waitForSelector('#laufend', { state: 'detached' });
  assert.doesNotMatch(await seite.textContent('#verlauf'), /Wort3/);
  assert.equal(attrappe.stapel.size, vorher + 1);
  assert.deepEqual([...attrappe.stapel.values()].at(-1).params.output_config, { effort: 'max' });
  assert.equal(attrappe.kosten.length, kostenVorher + 1);
  // Gedanken zum Aufklappen wie sonst
  assert.equal(await seite.locator('.von-claude details.gedanken').count(), 1);

  // App zu, während es läuft: nach dem Neustart kommt die Antwort trotzdem
  attrappe.steuerung.stapelRunden = 1000;
  await seite.fill('#frage', 'Noch eine lange Frage, endlos');
  await seite.press('#frage', 'Enter');
  await seite.waitForSelector('#laufend:has-text("arbeitet im Hintergrund")', { timeout: 15_000 });
  await seite.waitForTimeout(300);
  await seite.reload();
  await seite.waitForSelector('.eintrag');
  await seite.click('.eintrag-knopf');
  await seite.waitForSelector('#laufend:has-text("arbeitet im Hintergrund")', { timeout: 15_000 });
  attrappe.steuerung.stapelRunden = 0;
  await seite.waitForSelector('.von-claude:has-text("Du hast gefragt: Noch eine lange Frage")');
  await seite.waitForSelector('#laufend', { state: 'detached' });
  assert.equal(attrappe.stapel.size, vorher + 2, 'nach dem Neustart kein zweiter Auftrag');

  // Werkzeug (Artefakt) schon live benutzt: geht mit in den Auftrag, das Artefakt geht auf
  attrappe.steuerung.stapelRunden = 1;
  await seite.fill('#frage', 'Schreib einen Brief, endlos');
  await seite.press('#frage', 'Enter');
  await seite.waitForSelector('#artefakt:not([hidden]) .artefakt-titel:has-text("Brief an die Hausverwaltung")', { timeout: 15_000 });
  await seite.waitForSelector('.von-claude:has-text("Du hast gefragt: Schreib einen Brief")');
  assert.equal([...attrappe.stapel.values()].at(-1).params.messages.at(-1).content[0].type, 'tool_result');

  // Ohne Netz: wartet, und fragt nach, sobald es wieder da ist
  attrappe.steuerung.stapelRunden = 1000;
  await seite.fill('#frage', 'Frage vor dem Funkloch, endlos');
  await seite.press('#frage', 'Enter');
  await seite.waitForSelector('#laufend:has-text("arbeitet im Hintergrund")', { timeout: 15_000 });
  await seite.route(`${funktion.url}/**`, (r) => r.abort());
  await seite.route(funktion.url, (r) => r.abort());
  await kontext.setOffline(true);
  await seite.waitForSelector('#laufend:has-text("wartet auf Netz")');
  attrappe.steuerung.stapelRunden = 0;
  await seite.unroute(`${funktion.url}/**`);
  await seite.unroute(funktion.url);
  await kontext.setOffline(false);
  await seite.waitForSelector('.von-claude:has-text("Du hast gefragt: Frage vor dem Funkloch")');

  // Stopp bricht den Auftrag ab
  attrappe.steuerung.stapelRunden = 1000;
  await seite.fill('#frage', 'Das brauche ich doch nicht, endlos');
  await seite.press('#frage', 'Enter');
  await seite.waitForSelector('#laufend:has-text("arbeitet im Hintergrund")', { timeout: 15_000 });
  const laufender = [...attrappe.stapel.values()].at(-1);
  await seite.click('#senden');
  await seite.waitForSelector('#laufend', { state: 'detached' });
  for (let i = 0; i < 40 && !laufender.abgebrochen; i++) await seite.waitForTimeout(50);
  assert.equal(laufender.abgebrochen, true);

  attrappe.steuerung.stapelRunden = 1;
  assert.deepEqual(fehler, []);
  await kontext.close();
});

test('Bereich Code (27.12.2026): Aufgabe starten, Verlauf, Erlauben, Datei, Archiv, geplante Aufgaben, ohne Netz', async () => {
  const { seite, kontext, fehler } = await neueSeite({ viewport: { width: 412, height: 860 }, hasTouch: true, isMobile: true });
  await kontext.addInitScript(() => { globalThis.AUFGABE_TAKT_MS = 150; });
  await melde(seite, 'amy@test.de', 'geheim-amy');
  if (await seite.locator('#neuigkeit[open]').count()) await seite.click('#neuigkeit button[value=ok]');
  await seite.click('#tabs [data-act=tab-code]');
  assert.equal(await seite.getAttribute('#tabs [data-tab=code]', 'aria-current'), 'page');
  await seite.waitForSelector('.code-seite .bereich-leer:has-text("Lass Claude etwas erledigen")');
  assert.equal(await seite.getAttribute('#frage', 'placeholder'), 'Aufgabe für Claude');
  assert.equal(await seite.isVisible('#knopf-plus'), false, 'bei Aufgaben keine Anhänge');

  // Aufgabe starten: geht mit Modell und Aufwand aus dem Menü an die Funktion
  await seite.fill('#frage', 'Schreib mir eine Packliste');
  await seite.click('#senden');
  await seite.waitForSelector('.von-claude:has-text("Erledigt: Schreib mir eine Packliste")');
  const sitzung = [...attrappe.agenten.sitzungen.values()].at(-1);
  assert.deepEqual(sitzung.body.agent.model, { id: 'claude-opus-5-5', effort: 'medium' });
  assert.match(await seite.textContent('#titel'), /Schreib mir eine Packliste/);
  assert.equal(await seite.locator('.von-dir .blase:has-text("Schreib mir eine Packliste")').count(), 1);
  // Werkzeug als aufklappbarer Schritt, Datei zum Herunterladen
  await seite.click('.werkzeug-schritt summary');
  assert.match(await seite.textContent('.werkzeug-schritt pre'), /geschrieben/);
  const [download] = await Promise.all([seite.waitForEvent('download'), seite.click('[data-act=aufgabe-datei]')]);
  assert.equal(download.suggestedFilename(), 'ergebnis.md');

  // Nachfrage in derselben Aufgabe
  await seite.fill('#frage', 'Noch Sonnencreme dazu');
  await seite.click('#senden');
  await seite.waitForSelector('.von-claude:has-text("Erledigt: Noch Sonnencreme dazu")');

  // Erlaubnis: Karte, Erlauben, weiter
  await seite.click('.kopf [data-act=tab-code]');
  await seite.waitForSelector('.aufgabe-zeile:has-text("Schreib mir eine Packliste")');
  await seite.fill('#frage', 'Räum den Ordner auf, mit erlaubnis');
  await seite.click('#senden');
  await seite.waitForSelector('.code-karte.erlaubnis:has-text("rm -rf alt/")');
  await seite.waitForSelector('.status-punkt', { state: 'detached' }).catch(() => {});
  await seite.click('[data-act=aufgabe-erlauben]');
  await seite.waitForSelector('.von-claude:has-text("Alte Dateien gelöscht.")');
  assert.equal(await seite.locator('.code-karte.erlaubnis').count(), 0);

  // Stopp, solange Claude arbeitet
  attrappe.steuerung.agentRunden = 1000;
  await seite.click('.kopf [data-act=tab-code]');
  await seite.fill('#frage', 'Das dauert lange');
  await seite.click('#senden');
  await seite.waitForSelector('.laufend:has-text("arbeitet")');
  assert.equal(await seite.getAttribute('#senden', 'aria-label'), 'Antwort anhalten');
  await seite.click('#senden');
  await seite.waitForSelector('.laufend', { state: 'detached' });
  assert.equal(attrappe.agenten.gesendet.at(-1).type, 'user.interrupt');
  attrappe.steuerung.agentRunden = 1;

  // Liste: Status, Gruppieren nach Status, Archivieren
  await seite.click('.kopf [data-act=tab-code]');
  await seite.waitForSelector('.aufgabe-zeile:has-text("Das dauert lange")');
  assert.equal(await seite.locator('.aufgabe-zeile').count(), 3);
  await seite.click('[data-act=code-menue-umschalten]');
  await seite.click('[data-act=code-gruppe][data-wert=status]');
  await seite.waitForSelector('.gruppe-titel:has-text("Fertig")');
  await seite.click('.aufgabe-zeile:has-text("Schreib mir eine Packliste")');
  await seite.click('[data-act=aufgabe-archivieren]');
  await seite.waitForSelector('.code-seite');
  await seite.waitForFunction(() => document.querySelectorAll('.aufgabe-zeile').length === 2);
  await seite.click('[data-act=code-menue-umschalten]');
  await seite.click('[data-act=code-filter][data-wert=archiviert]');
  await seite.waitForSelector('.aufgabe-zeile:has-text("Schreib mir eine Packliste")');
  await seite.click('[data-act=code-menue-umschalten]');
  await seite.click('[data-act=code-filter][data-wert=alle]');

  // Geplante Aufgaben
  await seite.click('[data-act=code-menue-umschalten]');
  await seite.click('[data-act=plaene-oeffnen]');
  await seite.waitForSelector('.plaene-seite .bereich-leer:has-text("Noch keine geplanten Aufgaben")');
  assert.equal(await seite.isVisible('#eingabe'), false);
  await seite.click('[data-act=plan-neu]');
  await seite.fill('#plan-name', 'Wetter am Morgen');
  await seite.fill('#plan-text', 'Brauche ich einen Schirm?');
  assert.equal(await seite.isVisible('#plan-tag'), false);
  await seite.selectOption('#plan-art', 'woechentlich');
  assert.equal(await seite.isVisible('#plan-tag'), true);
  await seite.selectOption('#plan-tag', '3');
  await seite.fill('#plan-zeit', '06:45');
  await seite.click('#plan-form [type=submit]');
  await seite.waitForSelector('.plan-zeile:has-text("Jeden Mittwoch um 6:45")');
  const plan = [...attrappe.agenten.plaene.values()].at(-1);
  assert.equal(plan.schedule.expression, '45 6 * * 3');
  assert.equal(plan.schedule.timezone, 'Europe/Berlin');
  await seite.click('[data-act=plan-pausieren]');
  await seite.waitForSelector('.plan-zeile:has-text("Pausiert")');
  await seite.click('[data-act=plan-pausieren]');
  await seite.waitForSelector('.plan-zeile:has-text("Nächster Lauf")');
  await seite.click('[data-act=plan-jetzt]');
  await seite.waitForSelector('.von-claude:has-text("Erledigt: Brauche ich einen Schirm?")');
  await seite.click('.kopf [data-act=tab-code]');
  await seite.waitForSelector('.aufgabe-zeile:has-text("Wetter am Morgen") .plan-zeichen');
  await seite.click('[data-act=code-menue-umschalten]');
  await seite.click('[data-act=plaene-oeffnen]');
  await seite.click('[data-act=plan-loeschen]');
  await seite.waitForSelector('.plaene-seite .bereich-leer');
  assert.equal(plan.status, 'archived');

  // Ohne Netz: Aufgabe wartet sichtbar und startet von selbst, sobald Netz da ist
  await seite.click('#tabs [data-act=tab-code]');
  await seite.waitForSelector('.code-seite');
  const vorher = attrappe.agenten.sitzungen.size;
  await seite.route(funktion.url, (r) => r.abort());
  await kontext.setOffline(true);
  await seite.fill('#frage', 'Im Funkloch gestellt');
  await seite.click('#senden');
  await seite.waitForSelector('.code-karte:has-text("Wartet auf Netz")');
  await seite.click('.kopf [data-act=tab-code]');
  await seite.waitForSelector('.aufgabe-zeile:has-text("Im Funkloch gestellt"):has-text("wartet auf Netz")');
  assert.equal(attrappe.agenten.sitzungen.size, vorher);
  await seite.unroute(funktion.url);
  await kontext.setOffline(false);
  await seite.waitForFunction(() => !document.querySelector('.aufgabe-zeile .status-punkt.wartet'));
  assert.equal(attrappe.agenten.sitzungen.size, vorher + 1);
  assert.match([...attrappe.agenten.sitzungen.values()].at(-1).body.initial_events[0].content[0].text, /Im Funkloch gestellt/);

  assert.deepEqual(fehler, []);
  await kontext.close();
});

test('Genau einmal (Fassung 26, 31.12.2026): App zu beim Abschicken, Antwort verloren, „Nicht senden“ mittendrin, Start offen', async () => {
  // Tobi, 31.12.2026: „Ja mach“ auf „Eine Aufgabe, die ohne Netz gestellt wurde, kann doppelt starten. Das passiert, wenn
  // die App genau in dem Moment zugeht, in dem die Aufgabe rausgeht.“
  const warte = (ms) => new Promise((r) => setTimeout(r, ms));
  const { seite: erste, kontext, fehler } = await neueSeite({ viewport: { width: 412, height: 860 }, hasTouch: true, isMobile: true });
  await kontext.addInitScript(() => { globalThis.AUFGABE_NOCHMAL_MS = 400; });
  const istStart = (r) => /"aufgabe-start"/.test(r.request().postData() || '');
  const antworte = (r, status, koerper) => r.fulfill({ status, headers: { 'access-control-allow-origin': '*' }, body: koerper });
  const gestartet = (text) => [...attrappe.agenten.sitzungen.values()].filter((s) => s.body.initial_events[0].content[0].text === text).length;
  const neue = async () => {
    const s = await kontext.newPage();
    s.on('pageerror', (e) => fehler.push(String(e)));
    return s;
  };
  try {
    await melde(erste, 'amy@test.de', 'geheim-amy');
    if (await erste.locator('#neuigkeit[open]').count()) await erste.click('#neuigkeit button[value=ok]');

    // Im Funkloch gestellt, dann ist die App zu. Beim nächsten Öffnen geht die Aufgabe hinaus und kommt bei der Funktion
    // an – aber da ist die App schon wieder zu und erfährt es nicht
    await erste.click('#tabs [data-act=tab-code]');
    await kontext.setOffline(true);
    await erste.fill('#frage', 'App zu beim Abschicken');
    await erste.click('#senden');
    await erste.waitForSelector('.code-karte:has-text("Wartet auf Netz")');
    await erste.goto('about:blank');
    await erste.close();
    await kontext.setOffline(false);
    const zweite = await neue();
    const angekommen = new Promise((ok) => {
      zweite.route(funktion.url, async (r) => {
        if (!istStart(r)) return r.continue();
        await r.fetch();
        ok();
      });
    });
    await zweite.goto(`${statisch.url}/`);
    await angekommen;
    await zweite.close();
    assert.equal(gestartet('App zu beim Abschicken'), 1);

    const seite = await neue();
    await seite.goto(`${statisch.url}/`);
    await seite.click('#tabs [data-act=tab-code]');
    await seite.waitForSelector('.aufgabe-zeile:has-text("App zu beim Abschicken") .status-punkt:not(.wartet)');
    await warte(500);
    assert.equal(gestartet('App zu beim Abschicken'), 1, 'startet nicht noch einmal');
    assert.equal(await seite.locator('.aufgabe-zeile:has-text("App zu beim Abschicken")').count(), 1, 'und steht einmal in der Liste');

    // Mit Netz gestellt, aber die Antwort geht unterwegs verloren
    await seite.route(funktion.url, async (r) => {
      if (!istStart(r)) return r.continue();
      await r.fetch();
      return r.abort();
    });
    await seite.fill('#frage', 'Antwort verloren');
    await seite.click('#senden');
    await seite.waitForSelector('.code-karte:has-text("Wartet auf Netz")');
    assert.equal(gestartet('Antwort verloren'), 1);
    await seite.unroute(funktion.url);
    await seite.evaluate(() => dispatchEvent(new Event('online')));
    await seite.waitForSelector('.von-claude:has-text("Erledigt: Antwort verloren")');
    assert.equal(gestartet('Antwort verloren'), 1);

    // Ob sie läuft, ist offen: einmal sagt es die Funktion, einmal kommt nur ein Fehler vom Server davor. Sie bleibt
    // stehen und fragt von selbst wieder
    const offen = [[503, '{"fehler":"Noch nicht sicher gestartet.","spaeter":true}'], [504, 'Gateway Timeout']];
    await seite.route(funktion.url, (r) => (istStart(r) && offen.length ? antworte(r, ...offen.shift()) : r.continue()));
    await seite.click('.kopf [data-act=tab-code]');
    await seite.waitForSelector('.code-seite');
    await seite.fill('#frage', 'Erst offen');
    await seite.click('#senden');
    await seite.waitForSelector('.von-claude:has-text("Erledigt: Erst offen")');
    assert.deepEqual([offen.length, gestartet('Erst offen')], [0, 1]);

    // Ein klarer Fehler: Der Text steht wieder im Feld, und nichts wartet
    await seite.unroute(funktion.url);
    await seite.route(funktion.url, (r) => (istStart(r) ? antworte(r, 502, '{"fehler":"Das API-Guthaben ist aufgebraucht."}') : r.continue()));
    await seite.click('.kopf [data-act=tab-code]');
    await seite.waitForSelector('.code-seite');
    await seite.fill('#frage', 'Geht nicht');
    await seite.click('#senden');
    await seite.waitForSelector('.code-seite:has-text("Das API-Guthaben ist aufgebraucht.")');
    assert.equal(await seite.inputValue('#frage'), 'Geht nicht');
    assert.equal(await seite.locator('.status-punkt.wartet').count(), 0);

    // Zwei warten. Während die eine hinausgeht, tippt sie bei der anderen „Nicht senden“ – dann startet die auch nicht
    await seite.unroute(funktion.url);
    await kontext.setOffline(true);
    for (const text of ['Doch nicht', 'Diese schon']) {
      await seite.fill('#frage', text);
      await seite.click('#senden');
      await seite.waitForSelector('.code-karte:has-text("Wartet auf Netz")');
      await seite.click('.kopf [data-act=tab-code]');
      await seite.waitForSelector(`.aufgabe-zeile:has-text("${text}"):has-text("wartet auf Netz")`);
    }
    await seite.route(funktion.url, async (r) => {
      if (istStart(r)) await warte(1500);
      return r.continue();
    });
    await seite.click('.aufgabe-zeile:has-text("Doch nicht")');
    await kontext.setOffline(false);
    await warte(300);
    await seite.click('[data-act=aufgabe-nicht-senden]');
    await seite.waitForSelector('.aufgabe-zeile:has-text("Diese schon") .status-punkt:not(.wartet)');
    await warte(2000);
    assert.deepEqual([gestartet('Diese schon'), gestartet('Doch nicht')], [1, 0]);
    assert.deepEqual(fehler, []);
  } finally {
    await kontext.close();
    attrappe.tabellen.aufgaben.length = 0;
  }
});
