/*
 * Die Funktion sachen-push: Mitteilungen in der Sachen-App von Boxenstopp.
 *
 * Erst lauf.js allein in Node (wie Mahlzeit es testet): eine nachgebaute
 * Datenbank (PostgREST: sachen_nachricht, sachen_push, die RPCs) und ein
 * nachgebauter Push-Dienst, der mitschreibt – jede Nachricht wird mit dem
 * Schlüssel des Geräts wieder entschlüsselt. Dann die Funktion echt mit Deno
 * (handler.ts) gegen denselben Nachbau über HTTP.
 */

import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { webcrypto as crypto } from 'node:crypto';
import { lauf, probe, dienstErlaubt, PROBEN_JE_TAG, PROBE_TEXT, TTL_MAX, SUBJECT } from '../supabase/functions/sachen-push/lauf.js';
import { schluesselpaar, entschluesseln, b64url } from '../supabase/functions/sachen-push/webpush.js';
import { starteFunktion } from './umgebung.mjs';

const URL_DB = 'https://projekt.supabase.test';
const SCHLUESSEL = 'sb_secret_test';
const JETZT = Date.parse('2026-12-20T20:00:00Z');
const tag = 24 * 3600 * 1000;

/** Ein Gerät, wie der Browser es hätte: Abo mit p256dh und auth, dazu der private Schlüssel zum Entschlüsseln. */
async function geraet(host = 'fcm.googleapis.com', nr = Math.random().toString(36).slice(2)) {
  const paar = await crypto.subtle.generateKey({ name: 'ECDH', namedCurve: 'P-256' }, true, ['deriveBits']);
  const oeffentlich = new Uint8Array(await crypto.subtle.exportKey('raw', paar.publicKey));
  const auth = crypto.getRandomValues(new Uint8Array(16));
  return {
    abo: { endpoint: `https://${host}/fcm/send/${nr}`, keys: { p256dh: b64url.zu(oeffentlich), auth: b64url.zu(auth) } },
    privat: paar.privateKey, oeffentlich, auth,
  };
}

/** Die Datenbank und der Push-Dienst zum Nachbauen – holen(url, init) wie fetch. */
function nachbau(vapid) {
  const z = { nachrichten: [], abos: [], gesendet: [], status: {}, rpc: [], warten: 0 };
  const json = (body, status = 200) => new Response(status === 204 ? null : body === null ? '' : JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
  z.holen = async (adresse, init = {}) => {
    const u = new URL(adresse);
    const methode = init.method || 'GET';
    if (u.origin !== URL_DB) {
      // Der Push-Dienst
      if (z.warten) await new Promise((r) => setTimeout(r, z.warten));
      const status = z.status[u.href] ?? 201;
      z.gesendet.push({ endpoint: u.href, status, kopf: init.headers, koerper: new Uint8Array(init.body) });
      return new Response('', { status });
    }
    assert.equal(init.headers?.apikey, SCHLUESSEL, 'mit dem Betreiber-Schlüssel');
    const pfad = u.pathname.replace('/rest/v1/', '');
    const p = Object.fromEntries(u.searchParams);
    const rumpf = init.body ? JSON.parse(init.body) : {};
    if (pfad === 'rpc/freizeit_push_schluessel') return json(vapid);
    if (pfad === 'rpc/sachen_push_nehmen') {
      z.rpc.push(['nehmen', rumpf.p_id, rumpf.p_kennung]);
      const n = z.nachrichten.find((x) => x.id === rumpf.p_id);
      if (!n || Date.parse(n.bis) <= JETZT || n.erreicht.includes(rumpf.p_kennung)) return json(false);
      n.erreicht.push(rumpf.p_kennung);
      return json(true);
    }
    if (pfad === 'rpc/sachen_push_zurueck') {
      z.rpc.push(['zurueck', rumpf.p_id, rumpf.p_kennung]);
      const n = z.nachrichten.find((x) => x.id === rumpf.p_id);
      if (n) n.erreicht = n.erreicht.filter((k) => k !== rumpf.p_kennung);
      return json(null);
    }
    if (pfad === 'sachen_nachricht' && methode === 'GET') {
      const grenze = Date.parse(p.bis.replace(/^gt\./, ''));
      return json(z.nachrichten.filter((n) => Date.parse(n.bis) > grenze).map((n) => ({ ...n, erreicht: [...n.erreicht] })));
    }
    if (pfad === 'sachen_push') {
      const k = p.kennung?.replace(/^eq\./, '');
      const treffer = z.abos.filter((a) => !k || a.kennung === k);
      if (methode === 'GET') return json(treffer.map((a) => ({ ...a })));
      if (methode === 'DELETE') { z.abos = z.abos.filter((a) => !treffer.includes(a)); return json(null, 204); }
      if (methode === 'PATCH') { for (const a of treffer) Object.assign(a, rumpf); return json(null, 204); }
    }
    return json({ message: `unbekannt: ${methode} ${pfad}` }, 404);
  };
  return z;
}

const lies = async (g, eintrag) => JSON.parse((await entschluesseln(eintrag.koerper, g)).text);
const kennung = (s) => s.padEnd(24, '0');
const VAPID = await schluesselpaar();

test('eine Nachricht an Marielle: an jedes ihrer Geräte, nicht an Amy – entschlüsselt mit Titel, Text und Farbe', async () => {
  const z = nachbau(VAPID);
  const [handy, tablet, amy] = await Promise.all([geraet(), geraet('web.push.apple.com'), geraet()]);
  z.abos.push({ kennung: kennung('handy'), wer: 'marielle', abo: handy.abo, farbe: 'lila' }, { kennung: kennung('tablet'), wer: 'marielle', abo: tablet.abo, farbe: '' }, { kennung: kennung('amy'), wer: 'amy', abo: amy.abo, farbe: '' });
  z.nachrichten.push({ id: 1, an: 'marielle', titel: 'Neu in Sachen', text: 'Alles aus deiner Skizze ist eingebaut ✨', erreicht: [], bis: new Date(JETZT + 14 * tag).toISOString() });
  const e = await lauf({ url: URL_DB, schluessel: SCHLUESSEL, holen: z.holen, jetzt: JETZT });
  assert.deepEqual([e.nachrichten, e.gesendet, e.tot, e.fehler], [1, 2, 0, 0]);
  assert.deepEqual(z.gesendet.map((x) => x.endpoint), [handy.abo.endpoint, tablet.abo.endpoint]);
  assert.deepEqual(await lies(handy, z.gesendet[0]), { titel: 'Neu in Sachen', text: 'Alles aus deiner Skizze ist eingebaut ✨', tag: 'sachen-1', farbe: 'lila' });
  assert.deepEqual(await lies(tablet, z.gesendet[1]), { titel: 'Neu in Sachen', text: 'Alles aus deiner Skizze ist eingebaut ✨', tag: 'sachen-1' });
  assert.deepEqual(z.nachrichten[0].erreicht, [kennung('handy'), kennung('tablet')]);
  // Ausweis beim Dienst: VAPID mit dem öffentlichen Schlüssel, die Adresse der Sachen-App als sub, haltbar höchstens eine Woche
  const kopf = z.gesendet[0].kopf;
  assert.match(kopf.Authorization, new RegExp(`^vapid t=[\\w-]+\\.[\\w-]+\\.[\\w-]+, k=${VAPID.oeffentlich}$`));
  const inhalt = JSON.parse(Buffer.from(kopf.Authorization.split('.')[1], 'base64url').toString());
  assert.equal(inhalt.sub, SUBJECT);
  assert.equal(inhalt.aud, 'https://fcm.googleapis.com');
  assert.equal(Number(kopf.TTL), TTL_MAX);
  assert.equal(kopf.Topic, 'sachen-1');
  assert.ok(!JSON.stringify(e).includes('fcm/send'), 'im Ergebnis keine Adressen');
});

test('nie doppelt: ein zweiter Lauf schickt nichts – und zwei Läufe zugleich jedem Gerät nur eine', async () => {
  const z = nachbau(VAPID);
  const g = await geraet();
  z.abos.push({ kennung: kennung('a'), wer: 'marielle', abo: g.abo, farbe: '' });
  z.nachrichten.push({ id: 7, an: 'marielle', titel: 'Sachen', text: 'Hallo', erreicht: [], bis: new Date(JETZT + tag).toISOString() });
  z.warten = 30;
  const [a, b] = await Promise.all([1, 2].map(() => lauf({ url: URL_DB, schluessel: SCHLUESSEL, holen: z.holen, jetzt: JETZT })));
  assert.equal(a.gesendet + b.gesendet, 1);
  assert.equal(z.gesendet.length, 1);
  const c = await lauf({ url: URL_DB, schluessel: SCHLUESSEL, holen: z.holen, jetzt: JETZT });
  assert.equal(c.gesendet, 0);
  assert.equal(z.gesendet.length, 1);
  // TTL nach der Zeit, die bleibt (ein Tag)
  assert.equal(Number(z.gesendet[0].kopf.TTL), 24 * 3600);
});

test('ein Gerät, das sich später anmeldet, bekommt die wartende Nachricht noch', async () => {
  const z = nachbau(VAPID);
  z.nachrichten.push({ id: 3, an: 'marielle', titel: 'Sachen', text: 'Wartet', erreicht: [], bis: new Date(JETZT + 3 * tag).toISOString() });
  const leer = await lauf({ url: URL_DB, schluessel: SCHLUESSEL, holen: z.holen, jetzt: JETZT });
  assert.deepEqual([leer.nachrichten, leer.gesendet], [1, 0]);
  const g = await geraet();
  z.abos.push({ kennung: kennung('spaet'), wer: 'marielle', abo: g.abo, farbe: '' });
  const e = await lauf({ url: URL_DB, schluessel: SCHLUESSEL, holen: z.holen, jetzt: JETZT + tag });
  assert.equal(e.gesendet, 1);
  assert.equal((await lies(g, z.gesendet[0])).text, 'Wartet');
});

test('abgelaufen: geht nicht mehr raus', async () => {
  const z = nachbau(VAPID);
  const g = await geraet();
  z.abos.push({ kennung: kennung('a'), wer: 'marielle', abo: g.abo, farbe: '' });
  z.nachrichten.push({ id: 4, an: 'marielle', titel: 'Sachen', text: 'Alt', erreicht: [], bis: new Date(JETZT - 1000).toISOString() });
  const e = await lauf({ url: URL_DB, schluessel: SCHLUESSEL, holen: z.holen, jetzt: JETZT });
  assert.deepEqual([e.nachrichten, e.gesendet, z.gesendet.length], [0, 0, 0]);
});

test('Abo weg (410), fremder Dienst: das Gerät fliegt raus; Dienst gestört (500): zurück, der nächste Lauf schickt', async () => {
  const z = nachbau(VAPID);
  const [weg, fremd, gestoert] = await Promise.all([geraet(), geraet('push.example'), geraet()]);
  z.abos.push({ kennung: kennung('weg'), wer: 'marielle', abo: weg.abo, farbe: '' }, { kennung: kennung('fremd'), wer: 'marielle', abo: fremd.abo, farbe: '' }, { kennung: kennung('gestoert'), wer: 'marielle', abo: gestoert.abo, farbe: '' });
  z.status[weg.abo.endpoint] = 410;
  z.status[gestoert.abo.endpoint] = 500;
  z.nachrichten.push({ id: 5, an: 'marielle', titel: 'Sachen', text: 'Hallo', erreicht: [], bis: new Date(JETZT + tag).toISOString() });
  const e = await lauf({ url: URL_DB, schluessel: SCHLUESSEL, holen: z.holen, jetzt: JETZT });
  assert.deepEqual([e.gesendet, e.tot, e.fehler], [0, 2, 1]);
  assert.deepEqual(z.abos.map((a) => a.kennung), [kennung('gestoert')]);
  assert.ok(!z.gesendet.some((x) => x.endpoint.includes('push.example')), 'an einen fremden Dienst geht nichts');
  assert.deepEqual(z.nachrichten[0].erreicht, [kennung('weg'), kennung('fremd')]);
  delete z.status[gestoert.abo.endpoint];
  const f = await lauf({ url: URL_DB, schluessel: SCHLUESSEL, holen: z.holen, jetzt: JETZT });
  assert.equal(f.gesendet, 1);
  assert.equal((await lies(gestoert, z.gesendet.at(-1))).text, 'Hallo');
});

test('ohne wartende Nachricht: kein Abo gelesen, kein Schlüssel geholt', async () => {
  const z = nachbau(VAPID);
  const holen = async (a, i) => { assert.ok(!a.includes('sachen_push') && !a.includes('freizeit_push_schluessel'), a); return z.holen(a, i); };
  const e = await lauf({ url: URL_DB, schluessel: SCHLUESSEL, holen, jetzt: JETZT });
  assert.equal(e.nachrichten, 0);
});

test('Probe: nur an das eigene Gerät, höchstens fünfmal am Tag; unbekannt oder kaputt: nein', async () => {
  const z = nachbau(VAPID);
  const g = await geraet();
  z.abos.push({ kennung: kennung('probe'), wer: 'marielle', abo: g.abo, farbe: 'lila', proben: 0, probe_tag: null });
  const r = await probe({ url: URL_DB, schluessel: SCHLUESSEL, kennung: kennung('probe'), holen: z.holen, jetzt: JETZT });
  assert.equal(r.ok, true);
  assert.deepEqual(await lies(g, z.gesendet[0]), { titel: 'Sachen', text: PROBE_TEXT, tag: 'sachen-probe', farbe: 'lila' });
  for (let i = 1; i < PROBEN_JE_TAG; i++) assert.equal((await probe({ url: URL_DB, schluessel: SCHLUESSEL, kennung: kennung('probe'), holen: z.holen, jetzt: JETZT })).ok, true);
  assert.deepEqual(await probe({ url: URL_DB, schluessel: SCHLUESSEL, kennung: kennung('probe'), holen: z.holen, jetzt: JETZT }), { ok: false, grund: 'grenze' });
  assert.equal((await probe({ url: URL_DB, schluessel: SCHLUESSEL, kennung: kennung('probe'), holen: z.holen, jetzt: JETZT + tag })).ok, true, 'am nächsten Tag wieder');
  assert.deepEqual(await probe({ url: URL_DB, schluessel: SCHLUESSEL, kennung: kennung('gibtsnicht'), holen: z.holen, jetzt: JETZT }), { ok: false, grund: 'fehlt' });
  assert.deepEqual(await probe({ url: URL_DB, schluessel: SCHLUESSEL, kennung: 'x;drop', holen: z.holen, jetzt: JETZT }), { ok: false, grund: 'kennung' });
  z.status[g.abo.endpoint] = 404;
  const tot = await probe({ url: URL_DB, schluessel: SCHLUESSEL, kennung: kennung('probe'), holen: z.holen, jetzt: JETZT + 2 * tag });
  assert.equal(tot.grund, 'abo');
  assert.equal(z.abos.length, 0, 'ein totes Abo fliegt raus');
});

test('nur echte Push-Dienste', () => {
  for (const ja of ['https://fcm.googleapis.com/fcm/send/x', 'https://web.push.apple.com/abc', 'https://updates.push.services.mozilla.com/wpush/v2/x', 'https://wns2-par02p.notify.windows.com/w/?token=x']) assert.ok(dienstErlaubt(ja), ja);
  for (const nein of ['http://fcm.googleapis.com/x', 'https://fcm.googleapis.com.evil.example/x', 'https://127.0.0.1/x', 'kaputt']) assert.ok(!dienstErlaubt(nein), nein);
});

/* ---------------------------------------------- Die Funktion echt, mit Deno */

let server;
let funktion;
let z;

before(async () => {
  z = nachbau(VAPID);
  // Derselbe Nachbau über HTTP: /rest/v1/… ist die Datenbank, /netz/<host>/… der Push-Dienst
  server = http.createServer(async (req, res) => {
    const teile = [];
    for await (const t of req) teile.push(t);
    const body = Buffer.concat(teile);
    const ziel = req.url.startsWith('/netz/') ? `https://${req.url.slice(6)}` : `${URL_DB}${req.url}`;
    try {
      const r = await z.holen(ziel, { method: req.method, headers: { ...req.headers, apikey: req.headers.apikey }, body: body.length ? (req.url.startsWith('/netz/') ? body : body.toString()) : undefined });
      res.writeHead(r.status, { 'Content-Type': 'application/json' });
      res.end(await r.text());
    } catch (e) {
      res.writeHead(500, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ message: String(e.message) }));
    }
  });
  await new Promise((ok) => server.listen(0, '127.0.0.1', ok));
  funktion = await starteFunktion({ attrappe: `http://127.0.0.1:${server.address().port}`, geheim: SCHLUESSEL, datei: 'sachen-push-lokal.ts' });
});

after(async () => {
  await funktion?.schliessen();
  await new Promise((r) => (server ? server.close(r) : r()));
});

test('mit Deno: GET gibt den öffentlichen Schlüssel, POST {} schickt, Probe geht, OPTIONS für den Browser', async () => {
  // Die Zeit läuft hier echt: bis in der Zukunft
  z.nachrichten.length = 0;
  z.gesendet.length = 0;
  const g = await geraet();
  z.abos.length = 0;
  z.abos.push({ kennung: kennung('deno'), wer: 'marielle', abo: g.abo, farbe: 'lila', proben: 0, probe_tag: null });
  const get = await fetch(funktion.url);
  assert.equal(get.status, 200);
  assert.equal(get.headers.get('access-control-allow-origin'), '*');
  assert.deepEqual(await get.json(), { oeffentlich: VAPID.oeffentlich });
  const opt = await fetch(funktion.url, { method: 'OPTIONS' });
  assert.equal(opt.status, 204);
  z.nachrichten.push({ id: 9, an: 'marielle', titel: 'Neu in Sachen', text: 'Über Deno', erreicht: [], bis: new Date(Date.now() + 2 * tag).toISOString() });
  const post = await fetch(funktion.url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
  const e = await post.json();
  assert.equal(post.status, 200, JSON.stringify(e));
  assert.equal(e.gesendet, 1);
  assert.equal((await lies(g, z.gesendet[0])).text, 'Über Deno');
  const pr = await fetch(funktion.url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ art: 'probe', kennung: kennung('deno') }) });
  assert.equal(pr.status, 200);
  assert.equal((await lies(g, z.gesendet[1])).text, PROBE_TEXT);
  const falsch = await fetch(funktion.url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ art: 'probe', kennung: 'gibt-es-nicht-xxxxxxxxxx' }) });
  assert.equal(falsch.status, 400);
  assert.ok(!funktion.protokoll().includes('fcm/send'), 'im Protokoll keine Adressen');
});
