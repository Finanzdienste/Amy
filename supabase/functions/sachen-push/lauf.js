/*
 * sachen-push: Mitteilungen in der Sachen-App von Boxenstopp
 * (https://finanzdienste.github.io/Boxenstopp/sachen/).
 *
 * Tobi, 20.12.2026: „Gut, dann lass ihr ne push Nachricht schicken dass alles
 * eingebaut ist“ – und, weil Marielles Liste keine Push-Nachrichten kannte:
 * „Ja, bau Push für ihre Sachen-App ein“.
 *
 * Boxenstopps eigene Push-Nachrichten laufen über GitHub Actions im Daten-Repo
 * (push.json dort) – an das kommt ein Gast wie Marielle mit ihrem Schlüssel
 * nicht heran. Darum hier, ohne GitHub: Die App legt ihr Abo beim Push-Dienst
 * in sachen_push ab (sachen_push_melden, supabase/sql/sachen-push.sql), eine
 * Nachricht an jemanden steht in sachen_nachricht (nur der Betreiber schreibt
 * sie – Tobi über Claude). Die Datenbank stößt diese Funktion an, sobald eine
 * Nachricht dazukommt oder sich ein Gerät meldet, für das noch etwas wartet,
 * und stündlich, falls ein Anstoß verloren ging.
 *
 * Verschickt wird wie in Freizeit und Mahlzeit: webpush.js ist eine
 * unveränderte Kopie aus Finanzdienste/Freizeit (über Mahlzeit), der Ausweis
 * (VAPID) ist derselbe und liegt in der Datenbank (freizeit_push_schluessel).
 *
 * Ohne Deno-Besonderheiten – tests/sachen-push.test.mjs lässt denselben Code
 * in Node laufen, mit eigenem `holen` statt fetch.
 */
import { senden } from './webpush.js';

export const SUBJECT = 'https://finanzdienste.github.io/Boxenstopp/sachen/';
export const PROBEN_JE_TAG = 5;
/** Länger hält kein Push-Dienst eine Nachricht für ein Handy, das aus ist. */
export const TTL_MAX = 7 * 24 * 3600;
export const PROBE_TEXT = 'Das ist eine Probe – so kommen Mitteilungen in Sachen an.';

/** Nur an echte Push-Dienste – die Adresse kommt vom Handy, und die Funktion soll nicht irgendwohin schicken. */
const DIENSTE = /(^|\.)(fcm\.googleapis\.com|push\.apple\.com|push\.services\.mozilla\.com|notify\.windows\.com)$/;

export function dienstErlaubt(endpoint) {
  try {
    const u = new URL(endpoint);
    return u.protocol === 'https:' && DIENSTE.test(u.hostname);
  } catch {
    return false;
  }
}

export const kennungOk = (k) => /^[a-z0-9]{20,40}$/.test(k || '');

async function db(url, schluessel, pfad, init, holen) {
  const r = await holen(`${url}/rest/v1/${pfad}`, {
    ...init,
    headers: { apikey: schluessel, Authorization: `Bearer ${schluessel}`, 'Content-Type': 'application/json', ...((init && init.headers) || {}) },
  });
  const text = await r.text();
  if (!r.ok) throw new Error(`${pfad.split('?')[0]}: ${r.status} ${text.slice(0, 200)}`);
  return text.trim() ? JSON.parse(text) : null;
}

/** Derselbe Ausweis wie Freizeit und Mahlzeit: Das Paar liegt in der Datenbank, nur der Betreiber-Schlüssel kommt heran. */
export async function vapidHolen({ url, schluessel, holen = fetch }) {
  const paar = await db(url, schluessel, 'rpc/freizeit_push_schluessel', { method: 'POST', body: '{}' }, holen);
  if (!paar || typeof paar.oeffentlich !== 'string' || typeof paar.privat !== 'string') throw new Error('kein VAPID-Schlüsselpaar (freizeit_push_schluessel)');
  return { oeffentlich: paar.oeffentlich, privat: paar.privat, subject: SUBJECT };
}

/** Was der Service Worker der Sachen-App bekommt (sachen/sw.js zeigt es als Mitteilung). */
export const nutzlast = (titel, text, tag, farbe = '') => JSON.stringify({ titel: titel || 'Sachen', text, tag, ...(farbe ? { farbe } : {}) });

async function schicken(abo, inhalt, vapid, holen, { ttl, topic }) {
  if (!abo || !dienstErlaubt(abo.endpoint)) return { status: 0, dienst: 'unbekannter Dienst' };
  const dienst = new URL(abo.endpoint).host;
  try {
    return { status: await senden(abo, inhalt, vapid, { ttl, topic, holen }), dienst };
  } catch (e) {
    return { status: -1, dienst, fehler: String(e && e.message ? e.message : e).slice(0, 120) };
  }
}

const angekommen = (s) => s === 201 || s === 200;
const tot = (s) => s === 404 || s === 410 || s === 0;

/**
 * Ein Durchlauf: jede Nachricht, deren Zeit noch läuft, an jedes Gerät ihres
 * Empfängers, das sie noch nicht hat. Erst nehmen (sachen_push_nehmen trägt
 * die Kennung in erreicht ein – nur ein Lauf bekommt true), dann schicken: So
 * brummt nichts doppelt, auch wenn zwei Läufe zugleich kommen (neue Nachricht
 * und neues Gerät). Kommt sie nicht an (kein Netz, 5xx, 429), gibt der Lauf
 * sie zurück (sachen_push_zurueck), und der nächste versucht es noch einmal.
 * 404 und 410: Das Abo gibt es nicht mehr – es fliegt raus; die App legt beim
 * nächsten Öffnen ein neues ab. Zurück kommen nur Zahlen, nie Adressen.
 */
export async function lauf({ url, schluessel, vapid = null, holen = fetch, jetzt = Date.now() }) {
  const nachrichten = await db(url, schluessel, `sachen_nachricht?select=id,an,titel,text,erreicht,bis&bis=gt.${encodeURIComponent(new Date(jetzt).toISOString())}&order=id`, { method: 'GET' }, holen) || [];
  const ergebnis = { nachrichten: nachrichten.length, gesendet: 0, tot: 0, fehler: 0, versuche: [] };
  if (!nachrichten.length) return ergebnis;
  const abos = await db(url, schluessel, 'sachen_push?select=kennung,wer,abo,farbe', { method: 'GET' }, holen) || [];
  const weg = new Set();
  for (const n of nachrichten) {
    const erreicht = new Set(Array.isArray(n.erreicht) ? n.erreicht : []);
    for (const a of abos) {
      if (a.wer !== n.an || erreicht.has(a.kennung) || weg.has(a.kennung)) continue;
      const genommen = await db(url, schluessel, 'rpc/sachen_push_nehmen', { method: 'POST', body: JSON.stringify({ p_id: n.id, p_kennung: a.kennung }) }, holen);
      if (genommen !== true) continue;
      if (!vapid) vapid = await vapidHolen({ url, schluessel, holen });
      const ttl = Math.max(60, Math.min(TTL_MAX, Math.floor((Date.parse(n.bis) - jetzt) / 1000)));
      const r = await schicken(a.abo, nutzlast(n.titel, n.text, `sachen-${n.id}`, a.farbe), vapid, holen, { ttl, topic: `sachen-${n.id}` });
      ergebnis.versuche.push(`${n.id} ${r.dienst} ${r.fehler || r.status}`);
      if (angekommen(r.status)) { ergebnis.gesendet++; continue; }
      if (tot(r.status)) {
        await db(url, schluessel, `sachen_push?kennung=eq.${a.kennung}`, { method: 'DELETE' }, holen);
        weg.add(a.kennung);
        ergebnis.tot++;
        continue;
      }
      await db(url, schluessel, 'rpc/sachen_push_zurueck', { method: 'POST', body: JSON.stringify({ p_id: n.id, p_kennung: a.kennung }) }, holen);
      ergebnis.fehler++;
    }
  }
  return ergebnis;
}

/**
 * Eine Probe, jetzt gleich – der Knopf „Probe schicken“ in der App. Höchstens
 * PROBEN_JE_TAG am Tag (Berliner Zeit). Zurück kommt { ok, status } oder
 * { ok: false, grund }.
 */
export async function probe({ url, schluessel, kennung, vapid = null, holen = fetch, jetzt = Date.now() }) {
  if (!kennungOk(kennung)) return { ok: false, grund: 'kennung' };
  const zeilen = await db(url, schluessel, `sachen_push?kennung=eq.${kennung}&select=kennung,abo,farbe,proben,probe_tag`, { method: 'GET' }, holen);
  const z = zeilen && zeilen[0];
  if (!z) return { ok: false, grund: 'fehlt' };
  const heute = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Berlin' }).format(new Date(jetzt));
  const bisher = z.probe_tag === heute ? Number(z.proben) || 0 : 0;
  if (bisher >= PROBEN_JE_TAG) return { ok: false, grund: 'grenze' };
  await db(url, schluessel, `sachen_push?kennung=eq.${kennung}`, { method: 'PATCH', headers: { Prefer: 'return=minimal' }, body: JSON.stringify({ proben: bisher + 1, probe_tag: heute }) }, holen);
  if (!vapid) vapid = await vapidHolen({ url, schluessel, holen });
  const r = await schicken(z.abo, nutzlast('Sachen', PROBE_TEXT, 'sachen-probe', z.farbe), vapid, holen, { ttl: 600, topic: 'sachen-probe' });
  if (tot(r.status)) {
    await db(url, schluessel, `sachen_push?kennung=eq.${kennung}`, { method: 'DELETE' }, holen);
    return { ok: false, grund: 'abo', status: r.status, dienst: r.dienst };
  }
  return { ok: angekommen(r.status), status: r.status, dienst: r.dienst, ...(r.fehler ? { fehler: r.fehler } : {}) };
}
