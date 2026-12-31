/*
 * Agenten in „Frag mal“ – der Bereich „Code“ wie in der Claude-App.
 *
 * Eine Aufgabe ist eine Sitzung bei Anthropic Managed Agents (Beta): Claude
 * arbeitet dort selbstständig in einer eigenen Umgebung (Befehle, Dateien,
 * Websuche), so lange es braucht. Die Funktion legt die Sitzung an, schickt
 * Nachrichten, holt die Ereignisse ab und gibt sie der App in kurzer Form.
 * Die App fragt alle paar Sekunden nach (art "aufgabe-stand"); keine Anfrage
 * dauert lange, die 150 Sekunden von Supabase spielen also keine Rolle.
 *
 * Geplante Aufgaben sind „Deployments“: Anthropic startet zu festen Zeiten
 * von selbst eine Sitzung. Die Funktion findet sie über die Läufe und trägt
 * sie der Person zu.
 *
 * In Supabase steht nur, welche Sitzung wem gehört (fragmal_aufgaben,
 * fragmal_plaene), welche Aufgabe der App schon gestartet ist
 * (fragmal_starts) und die IDs von Umgebung und Agent (fragmal_einstellung).
 * Inhalte liegen bei Anthropic. Kosten: Tokens zu Listenpreisen plus
 * 0,08 $ pro Stunde Laufzeit; je Aufgabe höchstens BUDGET_CENT.
 */

import Anthropic from "npm:@anthropic-ai/sdk@1.7.0";
import { AUFWAENDE, datenbankKoepfe, fehlerText, kostenMerken, MODELL, MODELLE, type Umgebung } from "./handler.ts";

/* Ändert sich AGENT, diese Zahl hochzählen: Die Funktion aktualisiert den
 * Agenten dann beim nächsten Start einer Aufgabe. */
export const AGENT_FASSUNG = "1";
export const AGENT_NAME = "Frag mal Agent";
export const AGENT_SYSTEM =
  "Du bist Claude und arbeitest in der App „Frag mal“ selbstständig an einer " +
  "Aufgabe. Du hast eine eigene Umgebung mit Befehlszeile, Dateien und Internet " +
  "(Websuche, Seiten lesen, Pakete installieren). Antworte in der Sprache, in der " +
  "man dir schreibt. Arbeite die Aufgabe gründlich ab und sag am Ende kurz, was " +
  "du getan hast und was dabei herausgekommen ist. Dateien, die die Person " +
  "bekommen soll (Dokumente, Tabellen, Bilder, Code), legst du unter " +
  "/mnt/session/outputs/ ab; die App bietet sie zum Herunterladen an. Die App " +
  "zeigt Markdown an.";
export const BUDGET_CENT = "500";
const BUDGET_GROSS_CENT = "2000";

// deno-lint-ignore no-explicit-any
type Beta = any;

class Datenbankfehler extends Error {
  status: number;
  constructor(tabelle: string, status: number) {
    super(`Datenbank ${tabelle}: HTTP ${status}`);
    this.status = status;
  }
}

async function db(env: Umgebung, pfad: string, init: RequestInit = {}) {
  const antwort = await fetch(`${env.supabaseUrl}/rest/v1/${pfad}`, {
    ...init,
    headers: { ...datenbankKoepfe(env), ...(init.headers ?? {}) },
  });
  if (!antwort.ok) throw new Datenbankfehler(pfad.split("?")[0], antwort.status);
  const text = await antwort.text();
  return text ? JSON.parse(text) : null;
}

async function einstellung(env: Umgebung, schluessel: string): Promise<string | null> {
  const zeilen = await db(env, `fragmal_einstellung?schluessel=eq.${schluessel}&select=wert`);
  return zeilen?.[0]?.wert ?? null;
}

async function einstellungSetzen(env: Umgebung, schluessel: string, wert: string) {
  await db(env, "fragmal_einstellung?on_conflict=schluessel", {
    method: "POST",
    headers: { Prefer: "resolution=merge-duplicates,return=minimal" },
    body: JSON.stringify({ schluessel, wert }),
  });
}

function agentDefinition({ name = AGENT_NAME, modell = MODELL, aufwand = "medium", system = AGENT_SYSTEM } = {}) {
  return {
    name,
    model: { id: modell, effort: aufwand },
    system,
    tools: [{ type: "agent_toolset_20260401", default_config: { enabled: true, permission_policy: { type: "auto" } } }],
  };
}

/* Umgebung und Agent einmal anlegen und dann wiederverwenden. */
async function vorbereitet(b: Beta, env: Umgebung): Promise<{ umgebung: string; agent: string }> {
  let umgebung = await einstellung(env, "agent_umgebung");
  if (!umgebung) {
    const u = await b.environments.create({ name: "Frag mal", config: { type: "cloud", networking: { type: "unrestricted" } } });
    umgebung = u.id as string;
    await einstellungSetzen(env, "agent_umgebung", umgebung);
  }
  let agent = await einstellung(env, "agent_id");
  if (!agent) {
    const a = await b.agents.create(agentDefinition());
    agent = a.id as string;
    await einstellungSetzen(env, "agent_id", agent);
    await einstellungSetzen(env, "agent_fassung", AGENT_FASSUNG);
  } else if (await einstellung(env, "agent_fassung") !== AGENT_FASSUNG) {
    await b.agents.update(agent, agentDefinition());
    await einstellungSetzen(env, "agent_fassung", AGENT_FASSUNG);
  }
  return { umgebung: umgebung!, agent };
}

type Wahl = { modell: string; aufwand: string };

export function agentWahl(e: { modell?: unknown; aufwand?: unknown }): Wahl {
  const m = MODELLE[String(e.modell ?? "")] ?? MODELLE[MODELL];
  const aufwand = AUFWAENDE.includes(String(e.aufwand ?? "")) ? String(e.aufwand) : "medium";
  return { modell: m.modell, aufwand };
}

/* Was eine Aufgabe zusätzlich wissen soll: Datum, „Über mich“, Projekt. */
export function agentSystem(e: { datum?: unknown; ueberMich?: unknown; projekt?: { name?: unknown; anweisungen?: unknown } }): string {
  const teile = [AGENT_SYSTEM];
  if (e.datum) teile.push(`Die Aufgabe hat am ${String(e.datum).slice(0, 40)} begonnen.`);
  const p = e.projekt;
  if (p?.name || p?.anweisungen) {
    teile.push(`Die Aufgabe gehört zum Projekt „${String(p.name ?? "").trim().slice(0, 200)}“.` +
      (String(p.anweisungen ?? "").trim()
        ? `\nAnweisungen für dieses Projekt:\n<projekt_anweisungen>\n${String(p.anweisungen).trim().slice(0, 20000)}\n</projekt_anweisungen>`
        : ""));
  }
  const ueber = String(e.ueberMich ?? "").trim();
  if (ueber) teile.push(`Das hat die Person in den Einstellungen über sich eingetragen:\n<ueber_mich>\n${ueber.slice(0, 5000)}\n</ueber_mich>`);
  return teile.join("\n\n");
}

/* Ein Ereignis der Sitzung in kurzer Form für die App. */
// deno-lint-ignore no-explicit-any
export function kurzesEreignis(e: any): Record<string, unknown> | null {
  const basis = { id: e.id, zeit: e.processed_at ?? null };
  const text = (inhalt: unknown) => (Array.isArray(inhalt) ? inhalt : [])
    .filter((b: { type?: string }) => b?.type === "text").map((b: { text?: string }) => b.text ?? "").join("");
  switch (e.type) {
    case "user.message":
      return { ...basis, art: "du", text: text(e.content) };
    case "agent.message":
      return { ...basis, art: "claude", text: text(e.content) };
    case "agent.thinking":
      return { ...basis, art: "denkt" };
    case "agent.tool_use":
    case "agent.mcp_tool_use": {
      const eingabe = e.input ?? {};
      const kurz = String(eingabe.command ?? eingabe.file_path ?? eingabe.path ?? eingabe.query ?? eingabe.url ?? eingabe.pattern ?? "");
      return { ...basis, art: "werkzeug", name: e.name, kurz: kurz.slice(0, 300), erlaubnis: e.evaluated_permission ?? "allow", eingabe: JSON.stringify(eingabe).slice(0, 4000) };
    }
    case "agent.tool_result":
    case "agent.mcp_tool_result": {
      const inhalt = Array.isArray(e.content) ? text(e.content) : String(e.content ?? "");
      return { ...basis, art: "ergebnis", zu: e.tool_use_id ?? null, fehler: e.is_error === true, text: inhalt.slice(0, 4000) };
    }
    case "user.tool_confirmation":
      return { ...basis, art: "bestaetigt", zu: e.tool_use_id, ergebnis: e.result };
    case "session.status_running":
      return { ...basis, art: "laeuft" };
    case "session.status_idle":
      return { ...basis, art: "pause", grund: e.stop_reason?.type ?? "end_turn", offen: e.stop_reason?.event_ids ?? [] };
    case "session.status_terminated":
      return { ...basis, art: "ende" };
    case "session.error":
      return { ...basis, art: "fehler", text: String(e.error?.message ?? e.message ?? "Fehler").slice(0, 500) };
    case "agent.thread_context_compacted":
      return { ...basis, art: "zusammengefasst" };
    default:
      return null;
  }
}

/* Gesamtstatus aus Sitzung und letztem Halt. */
// deno-lint-ignore no-explicit-any
function statusAus(sitzung: any, ereignisse: Record<string, unknown>[]): string {
  if (sitzung.status === "terminated") return "fertig";
  if (sitzung.status === "running" || sitzung.status === "rescheduling") return "laeuft";
  const halt = ereignisse.findLast((e) => e.art === "pause");
  if (halt?.grund === "requires_action") return "wartet";
  if (halt?.grund === "budget_reached") return "budget";
  if (ereignisse.findLast((e) => e.art === "fehler" || e.art === "pause")?.art === "fehler") return "fehler";
  return "fertig";
}

type Zeile = { sitzung: string; nutzer: string; titel: string; modell: string | null; erstellt: string; status: string; kosten_usd: number; archiviert: boolean; plan: string | null };

async function aufgabeVon(env: Umgebung, nutzer: string, sitzung: string): Promise<Zeile | null> {
  if (!/^sesn_[A-Za-z0-9]+$/.test(sitzung)) return null;
  const z = await db(env, `fragmal_aufgaben?sitzung=eq.${sitzung}&nutzer=eq.${nutzer}&select=*`);
  return z?.[0] ?? null;
}

/* Kosten: list_cost der Sitzung (Cent) gegen das schon Aufgeschriebene. Nur
 * wer die Zeile mit dem alten Betrag erwischt, schreibt den Unterschied auf. */
// deno-lint-ignore no-explicit-any
async function kostenNachziehen(env: Umgebung, zeile: Zeile, sitzung: any, status: string) {
  const usd = Number(sitzung.usage?.list_cost?.amount ?? 0) / 100;
  const alt = Number(zeile.kosten_usd) || 0;
  if (usd <= alt && status === zeile.status) return;
  const neu = await db(env, `fragmal_aufgaben?sitzung=eq.${zeile.sitzung}&kosten_usd=eq.${alt}`, {
    method: "PATCH",
    headers: { Prefer: "return=representation" },
    body: JSON.stringify({ kosten_usd: Math.max(usd, alt), status }),
  });
  if (neu?.length && usd > alt) await kostenMerken(env, zeile.nutzer, `agent:${zeile.modell ?? MODELL}`, usd - alt);
}

/*
 * Jede Aufgabe startet genau einmal (31.12.2026).
 *
 * Die App gibt einer Aufgabe beim ersten Versuch eine Kennung und schickt bei
 * jedem weiteren dieselbe. Kam nur die Antwort nicht an – das Netz war weg, die
 * App ging in dem Moment zu –, bekommt der nächste Versuch die Aufgabe zurück,
 * die schon läuft. Vorher startete er eine zweite, und jede kostet Geld.
 *
 * Bevor eine Sitzung entsteht, kommt die Kennung in fragmal_starts; der
 * Primärschlüssel lässt nur einen Versuch durch. Danach steht dort die Sitzung.
 * Fehlt sie, ist der andere Versuch noch dabei – oder er ist abgebrochen. Dann
 * zeigt die Liste bei Anthropic, ob er noch eine angelegt hat
 * (metadata.kennung). Neu anlegen darf erst, wenn er sicher zu Ende ist:
 * Supabase beendet eine Funktion nach 150 Sekunden. Bis dahin heißt es
 * „spaeter“, und die App versucht es von selbst wieder.
 */
export const START_TOT_MS = 180_000;
/* So lange wartet eine Anfrage auf den anderen Versuch; die Tests stellen es kürzer. */
const START_GEDULD_MS = Number(globalThis.Deno?.env.get("START_GEDULD_MS")) || 25_000;

const warte = (ms: number) => new Promise((ok) => setTimeout(ok, ms));

/* Ob die Aufgabe schon läuft, lässt sich gerade nicht sagen: im Zweifel nichts
 * starten, die App fragt mit derselben Kennung wieder. */
class Unklar extends Error {
  constructor(grund: unknown) {
    super("Die Aufgabe ist noch nicht sicher gestartet. Die App versucht es gleich noch einmal.");
    console.error("Start unklar:", grund);
  }
}

const startZeile = (nutzer: string, kennung: string) => `fragmal_starts?nutzer=eq.${nutzer}&kennung=eq.${kennung}`;

/* Der Status eines Fehlers von Anthropic; 0, wenn gar keine Antwort kam. */
const apiStatus = (fehler: unknown) => fehler instanceof Anthropic.APIError ? Number(fehler.status) || 0 : 0;

/* Gibt es bei Anthropic schon eine Sitzung mit dieser Kennung? */
async function sitzungMit(b: Beta, kennung: string, seit: number): Promise<string | null> {
  let gesehen = 0;
  try {
    // Eine Minute Spielraum, falls die Uhren nicht gleich gehen
    for await (const s of b.sessions.list({ "created_at[gte]": new Date(seit - 60_000).toISOString(), include_archived: true })) {
      if (s.metadata?.kennung === kennung) return s.id;
      if (++gesehen >= 1000) break;
    }
  } catch (fehler) {
    // Ist die Abfrage selbst falsch, hilft kein Warten: dann wie früher, als gäbe es keine
    const status = apiStatus(fehler);
    if (!(status >= 400 && status < 500) || status === 408 || status === 429) throw fehler;
    console.error("Liste der Sitzungen:", fehler);
  }
  return null;
}

/* Merkt den Start vor. null: Dieser Versuch ist dran. Sonst die Sitzung, die es schon gibt. */
async function vormerken(b: Beta, env: Umgebung, nutzer: string, kennung: string): Promise<string | null> {
  const ende = Date.now() + START_GEDULD_MS;
  for (let runde = 1; ; runde++) {
    const neu = await db(env, "fragmal_starts?on_conflict=nutzer,kennung", {
      method: "POST",
      headers: { Prefer: "resolution=ignore-duplicates,return=representation" },
      body: JSON.stringify({ nutzer, kennung }),
    });
    if (neu?.length) return null;
    // Fehlt die Zeile jetzt, ist der andere gescheitert und hat sie freigegeben: gleich noch einmal vormerken
    const zeile = (await db(env, `${startZeile(nutzer, kennung)}&select=sitzung,versuch`))?.[0];
    if (zeile?.sitzung) return zeile.sitzung;
    if (zeile) {
      const seit = Date.parse(zeile.versuch);
      const tot = Date.now() - seit > START_TOT_MS;
      if (tot || runde % 4 === 0) {
        const da = await sitzungMit(b, kennung, seit);
        if (da) return da;
      }
      if (tot) {
        // Übernehmen darf nur, wer den alten Zeitpunkt noch erwischt
        const meins = await db(env, `${startZeile(nutzer, kennung)}&sitzung=is.null&versuch=eq.${encodeURIComponent(zeile.versuch)}`, {
          method: "PATCH",
          headers: { Prefer: "return=representation" },
          body: JSON.stringify({ versuch: new Date().toISOString() }),
        });
        if (meins?.length) return null;
      }
    }
    if (Date.now() > ende) throw new Unklar("der andere Versuch ist noch nicht fertig");
    await warte(1000);
  }
}

/* Legt die Sitzung an. Wiederholen darf das nicht das SDK: Ging nur die Antwort
 * verloren, entstünde eine zweite. Darum nach jedem unklaren Fehler erst
 * nachsehen. Der Fehler am Ende heißt: Es gibt sicher keine Sitzung. */
async function anlegen(b: Beta, angaben: Record<string, unknown>, kennung: string): Promise<string> {
  const seit = Date.now();
  for (let runde = 0; ; runde++) {
    try {
      return (await b.sessions.create(angaben, { maxRetries: 0, timeout: 40_000 })).id;
    } catch (fehler) {
      const status = apiStatus(fehler);
      const abgelehnt = status >= 400 && status < 500 && status !== 408;
      if (!abgelehnt) {
        let da: string | null;
        try {
          da = await sitzungMit(b, kennung, seit);
        } catch {
          throw new Unklar(fehler);
        }
        if (da) return da;
      }
      if (runde >= 2 || (abgelehnt && status !== 409 && status !== 429)) throw fehler;
      await warte(1000 * 2 ** runde);
    }
  }
}

/* Startet eine Aufgabe oder findet die, die mit dieser Kennung schon läuft.
 * Ohne Kennung (App bis Fassung 25) startet jede Anfrage eine neue. hinweis
 * kommt ins Protokoll. */
async function aufgabeStarten(
  b: Beta,
  env: Umgebung,
  nutzer: string,
  // deno-lint-ignore no-explicit-any
  e: any,
  text: string,
): Promise<{ daten: Record<string, unknown>; hinweis?: string }> {
  let kennung = /^[\w-]{8,80}$/.test(String(e.kennung ?? "")) ? String(e.kennung) : null;
  let hinweis: string | undefined;
  let sitzung: string | null = null;
  if (kennung) {
    try {
      sitzung = await vormerken(b, env, nutzer, kennung);
    } catch (fehler) {
      // Bis hierher hat dieser Versuch nichts gestartet
      if (fehler instanceof Unklar) throw fehler;
      // Fehlt die Tabelle oder das Recht darauf, hilft kein Warten: lieber wie früher starten als nie
      if (!(fehler instanceof Datenbankfehler && [400, 401, 403, 404].includes(fehler.status))) throw new Unklar(fehler);
      console.error(fehler);
      kennung = null;
      hinweis = "ohne Vermerk";
    }
  }
  const schon = sitzung !== null;

  const titel = String(e.titel ?? "").trim().slice(0, 120) || text.replace(/\s+/g, " ").slice(0, 80);
  const wahl = agentWahl(e);
  if (!sitzung) {
    try {
      const { umgebung, agent } = await vorbereitet(b, env);
      const angaben = {
        agent: { type: "agent_with_overrides", id: agent, model: { id: wahl.modell, effort: wahl.aufwand }, system: agentSystem(e) },
        environment_id: umgebung,
        title: titel,
        metadata: { app: "fragmal", nutzer, ...(kennung ? { kennung } : {}) },
        budget: { type: "limit", max_list_cost: { amount: e.gross === true ? BUDGET_GROSS_CENT : BUDGET_CENT, currency: "USD" } },
        initial_events: [{ type: "user.message", content: [{ type: "text", text }] }],
      };
      sitzung = kennung ? await anlegen(b, angaben, kennung) : (await b.sessions.create(angaben)).id as string;
    } catch (fehler) {
      // Sicher nicht gestartet: freigeben, damit der nächste Versuch nicht wartet
      if (kennung && !(fehler instanceof Unklar)) {
        await db(env, `${startZeile(nutzer, kennung)}&sitzung=is.null`, { method: "DELETE" }).catch((f) => console.error(f));
      }
      throw fehler;
    }
  }

  try {
    if (kennung) {
      await db(env, startZeile(nutzer, kennung), { method: "PATCH", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ sitzung }) });
    }
    await db(env, "fragmal_aufgaben?on_conflict=sitzung", {
      method: "POST",
      headers: { Prefer: "resolution=ignore-duplicates,return=minimal" },
      body: JSON.stringify({ sitzung, nutzer, titel, modell: wahl.modell, status: "laeuft" }),
    });
    if (!schon) return { daten: { sitzung, titel, status: "laeuft" }, hinweis };
    const zeile = await aufgabeVon(env, nutzer, sitzung);
    return {
      daten: { sitzung, titel: zeile?.titel || titel, status: zeile?.status ?? "laeuft", erstellt: zeile?.erstellt ?? null, schon },
      hinweis: "lief schon",
    };
  } catch (fehler) {
    // Sie läuft, nur der Eintrag fehlt: Die App darf nicht hören, der Start sei gescheitert
    throw kennung ? new Unklar(fehler) : fehler;
  }
}

async function alleEreignisse(b: Beta, sitzung: string) {
  const liste: Record<string, unknown>[] = [];
  for await (const e of b.sessions.events.list(sitzung, { limit: 1000 })) {
    const k = kurzesEreignis(e);
    if (k) liste.push(k);
    if (liste.length > 5000) break;
  }
  return liste;
}

async function ausgaben(b: Beta, sitzung: string) {
  const dateien: { id: string; name: string; groesse: number; typ: string }[] = [];
  for await (const f of b.files.list({ scope_id: sitzung, betas: ["managed-agents-2026-04-01"] })) {
    if (!f.downloadable) continue;
    dateien.push({ id: f.id, name: String(f.filename ?? "datei").split("/").pop() || "datei", groesse: Number(f.size_bytes ?? 0), typ: f.mime_type ?? "" });
    if (dateien.length >= 50) break;
  }
  return dateien;
}

/* Das Modell des eigenen Agenten einer geplanten Aufgabe. */
// deno-lint-ignore no-explicit-any
async function planModell(b: Beta, d: any): Promise<string | null> {
  const id = typeof d.agent === "string" ? d.agent : d.agent?.id;
  if (!id) return null;
  try {
    const a = await b.agents.retrieve(id);
    return a.model?.id ?? (typeof a.model === "string" ? a.model : null);
  } catch {
    return null;
  }
}

/* Wann eine geplante Aufgabe läuft: aus der Wahl in der App ein Cron-Ausdruck. */
export function cronAus(zeit: { art?: unknown; stunde?: unknown; minute?: unknown; tag?: unknown }): string | null {
  const h = Math.trunc(Number(zeit.stunde));
  const m = Math.trunc(Number(zeit.minute ?? 0));
  if (!(m >= 0 && m <= 59)) return null;
  if (zeit.art === "stuendlich") return `${m} * * * *`;
  if (!(h >= 0 && h <= 23)) return null;
  if (zeit.art === "taeglich") return `${m} ${h} * * *`;
  if (zeit.art === "wochentags") return `${m} ${h} * * 1-5`;
  const tag = Math.trunc(Number(zeit.tag));
  if (zeit.art === "woechentlich" && tag >= 0 && tag <= 6) return `${m} ${h} * * ${tag}`;
  return null;
}

const ZEITZONE = "Europe/Berlin";

/* Läufe geplanter Aufgaben als Aufgaben der Person eintragen. */
async function laeufeEintragen(b: Beta, env: Umgebung, nutzer: string) {
  const plaene: { id: string; name: string }[] = await db(env, `fragmal_plaene?nutzer=eq.${nutzer}&select=id,name`) ?? [];
  for (const p of plaene) {
    try {
      const neu: Record<string, unknown>[] = [];
      for await (const lauf of b.deploymentRuns.list({ deployment_id: p.id, limit: 20 })) {
        if (lauf.session_id) neu.push({ sitzung: lauf.session_id, nutzer, titel: p.name, plan: p.id, erstellt: lauf.created_at ?? new Date().toISOString() });
        if (neu.length >= 20) break;
      }
      if (neu.length) {
        await db(env, "fragmal_aufgaben?on_conflict=sitzung", {
          method: "POST",
          headers: { Prefer: "resolution=ignore-duplicates,return=minimal" },
          body: JSON.stringify(neu),
        });
      }
    } catch (fehler) {
      console.error(fehler);
    }
  }
}

// deno-lint-ignore no-explicit-any
function planKurz(d: any, name: string, modell: string | null = null) {
  const start = (d.initial_events ?? []).find((e: { type?: string }) => e?.type === "user.message");
  const text = (start?.content ?? []).filter((b: { type?: string }) => b?.type === "text").map((b: { text?: string }) => b.text).join("");
  return {
    id: d.id, name,
    text,
    cron: d.schedule?.expression ?? "",
    aktiv: d.status === "active" && !d.paused_reason,
    pausiert: Boolean(d.paused_reason),
    naechste: d.schedule?.upcoming_runs_at?.[0] ?? null,
    zuletzt: d.schedule?.last_run_at ?? null,
    modell,
  };
}

/*
 * Alle Anfragen rund um Aufgaben und geplante Aufgaben. Gibt null zurück,
 * wenn die Art nicht dazugehört.
 */
export async function aufgabenAnfrage(
  art: string,
  // deno-lint-ignore no-explicit-any
  e: any,
  client: Anthropic,
  env: Umgebung,
  nutzer: string,
): Promise<{ status: number; daten: unknown; hinweis?: string } | null> {
  if (!art.startsWith("aufgabe-") && !art.startsWith("plan-")) return null;
  if (!env.secretKey) return { status: 500, daten: { fehler: "Ohne Datenbank gehen keine Aufgaben." } };
  const b: Beta = client.beta;
  try {
    if (art === "aufgabe-start") {
      const text = String(e.text ?? "").trim();
      if (!text) return { status: 400, daten: { fehler: "Was soll Claude tun?" } };
      if (text.length > 100_000) return { status: 413, daten: { fehler: "Die Aufgabe ist zu lang." } };
      const start = aufgabeStarten(b, env, nutzer, e, text);
      // Zu Ende bringen, auch wenn das Handy inzwischen aufgelegt hat (gibt es nur bei Supabase)
      // deno-lint-ignore no-explicit-any
      (globalThis as any).EdgeRuntime?.waitUntil?.(start.catch(() => {}));
      return { status: 200, ...(await start) };
    }

    if (art === "aufgabe-liste") {
      await laeufeEintragen(b, env, nutzer);
      const zeilen: Zeile[] = await db(env, `fragmal_aufgaben?nutzer=eq.${nutzer}&select=*&order=erstellt.desc&limit=200`) ?? [];
      // Laufende auffrischen, damit die Punkte in der Liste stimmen; dazu frisch
      // fertige ohne Kosten (Anthropic rechnet sie etwas später ab)
      const frisch = (z: Zeile) => (z.status === "fertig" && !Number(z.kosten_usd) && Date.now() - Date.parse(z.erstellt) < 86_400_000);
      for (const z of zeilen.filter((z) => z.status === "laeuft" || z.status === "wartet" || frisch(z)).slice(0, 10)) {
        try {
          const s = await b.sessions.retrieve(z.sitzung);
          const status = s.status === "running" || s.status === "rescheduling" ? "laeuft" : statusAus(s, await alleEreignisse(b, z.sitzung));
          await kostenNachziehen(env, z, s, status);
          z.status = status;
          z.kosten_usd = Math.max(Number(z.kosten_usd) || 0, Number(s.usage?.list_cost?.amount ?? 0) / 100);
        } catch (fehler) {
          if (fehler instanceof Anthropic.NotFoundError) z.status = "weg";
          else console.error(fehler);
        }
      }
      return {
        status: 200,
        daten: {
          aufgaben: zeilen.map((z) => ({
            sitzung: z.sitzung, titel: z.titel, modell: z.modell, erstellt: z.erstellt, status: z.status,
            kosten: Number(z.kosten_usd) || 0, archiviert: z.archiviert, plan: z.plan,
          })),
        },
      };
    }

    if (art.startsWith("aufgabe-")) {
      const zeile = await aufgabeVon(env, nutzer, String(e.sitzung ?? ""));
      if (!zeile) return { status: 404, daten: { fehler: "Diese Aufgabe gibt es nicht." } };
      const sitzung = zeile.sitzung;

      if (art === "aufgabe-stand") {
        const s = await b.sessions.retrieve(sitzung);
        const alle = await alleEreignisse(b, sitzung);
        const status = statusAus(s, alle);
        await kostenNachziehen(env, zeile, s, status);
        const nach = String(e.nach ?? "");
        const ab = nach ? alle.findIndex((x) => x.id === nach) + 1 : 0;
        // Was noch auf Erlaubnis wartet: angefragt, aber nicht bestätigt
        const bestaetigt = new Set(alle.filter((x) => x.art === "bestaetigt").map((x) => x.zu));
        const offen = status === "wartet"
          ? alle.filter((x) => x.art === "werkzeug" && x.erlaubnis === "ask" && !bestaetigt.has(x.id)).map((x) => x.id)
          : [];
        return {
          status: 200,
          daten: {
            status, offen,
            ereignisse: alle.slice(Math.max(0, ab)),
            kosten: Number(s.usage?.list_cost?.amount ?? 0) / 100,
            ...(status !== "laeuft" ? { dateien: await ausgaben(b, sitzung).catch(() => []) } : {}),
          },
        };
      }

      if (art === "aufgabe-senden") {
        const text = String(e.text ?? "").trim();
        if (!text) return { status: 400, daten: { fehler: "Die Nachricht ist leer." } };
        await b.sessions.events.send(sitzung, { events: [{ type: "user.message", content: [{ type: "text", text: text.slice(0, 100_000) }] }] });
        await db(env, `fragmal_aufgaben?sitzung=eq.${sitzung}`, { method: "PATCH", body: JSON.stringify({ status: "laeuft" }) });
        return { status: 200, daten: { ok: true } };
      }

      if (art === "aufgabe-stopp") {
        await b.sessions.events.send(sitzung, { events: [{ type: "user.interrupt" }] });
        return { status: 200, daten: { ok: true } };
      }

      if (art === "aufgabe-erlauben") {
        const ereignis = String(e.ereignis ?? "");
        if (!/^sevt_[A-Za-z0-9]+$/.test(ereignis)) return { status: 400, daten: { fehler: "Unbekannter Schritt." } };
        await b.sessions.events.send(sitzung, {
          events: [{
            type: "user.tool_confirmation", tool_use_id: ereignis, result: e.erlauben === true ? "allow" : "deny",
            ...(e.erlauben === true ? {} : { deny_message: "Die Person hat das abgelehnt. Such einen anderen Weg oder frag nach." }),
          }],
        });
        return { status: 200, daten: { ok: true } };
      }

      if (art === "aufgabe-datei") {
        const id = String(e.datei ?? "");
        const liste = await ausgaben(b, sitzung);
        const datei = liste.find((d) => d.id === id);
        if (!datei) return { status: 404, daten: { fehler: "Diese Datei gibt es nicht." } };
        if (datei.groesse > 20 * 1024 * 1024) return { status: 413, daten: { fehler: "Die Datei ist zu groß für die App (über 20 MB)." } };
        const bytes = new Uint8Array(await (await client.files.download(id)).arrayBuffer());
        let s = "";
        for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
        return { status: 200, daten: { name: datei.name, typ: datei.typ, daten: btoa(s) } };
      }

      if (art === "aufgabe-archivieren") {
        await db(env, `fragmal_aufgaben?sitzung=eq.${sitzung}`, { method: "PATCH", body: JSON.stringify({ archiviert: e.archiviert !== false }) });
        return { status: 200, daten: { ok: true } };
      }
    }

    if (art === "plan-liste") {
      const plaene: { id: string; name: string }[] = await db(env, `fragmal_plaene?nutzer=eq.${nutzer}&select=id,name&order=erstellt.asc`) ?? [];
      const liste = [];
      for (const p of plaene) {
        try {
          const d = await b.deployments.retrieve(p.id);
          if (d.status === "archived") continue;
          liste.push(planKurz(d, p.name, await planModell(b, d)));
        } catch (fehler) {
          if (!(fehler instanceof Anthropic.NotFoundError)) console.error(fehler);
        }
      }
      return { status: 200, daten: { plaene: liste } };
    }

    if (art === "plan-anlegen") {
      const name = String(e.name ?? "").trim().slice(0, 120);
      const text = String(e.text ?? "").trim();
      const cron = cronAus(e.zeit ?? {});
      if (!name || !text) return { status: 400, daten: { fehler: "Name und Aufgabe fehlen." } };
      if (!cron) return { status: 400, daten: { fehler: "Die Zeit passt nicht." } };
      const wahl = agentWahl(e);
      const { umgebung } = await vorbereitet(b, env);
      // Geplante Aufgaben nehmen keine Abweichungen vom Agenten an: Jede bekommt
      // ihren eigenen Agenten mit Modell, Aufwand und „Über mich“.
      const eigener = await b.agents.create(agentDefinition({
        name: `Frag mal: ${name}`.slice(0, 120), modell: wahl.modell, aufwand: wahl.aufwand, system: agentSystem({ ueberMich: e.ueberMich }),
      }));
      const d = await b.deployments.create({
        name,
        agent: eigener.id,
        environment_id: umgebung,
        initial_events: [{ type: "user.message", content: [{ type: "text", text: text.slice(0, 100_000) }] }],
        schedule: { type: "cron", expression: cron, timezone: ZEITZONE },
        budget: { type: "limit", max_list_cost: { amount: BUDGET_CENT, currency: "USD" } },
      });
      await db(env, "fragmal_plaene", { method: "POST", headers: { Prefer: "return=minimal" }, body: JSON.stringify({ id: d.id, nutzer, name }) });
      return { status: 200, daten: { plan: planKurz(d, name, wahl.modell) } };
    }

    if (art.startsWith("plan-")) {
      const id = String(e.id ?? "");
      const p = /^depl_[A-Za-z0-9]+$/.test(id) ? (await db(env, `fragmal_plaene?id=eq.${id}&nutzer=eq.${nutzer}&select=id,name`))?.[0] : null;
      if (!p) return { status: 404, daten: { fehler: "Diese geplante Aufgabe gibt es nicht." } };
      if (art === "plan-pausieren") {
        const d = e.pause === false ? await b.deployments.unpause(id) : await b.deployments.pause(id);
        return { status: 200, daten: { plan: planKurz(d, p.name, await planModell(b, d)) } };
      }
      if (art === "plan-jetzt") {
        const lauf = await b.deployments.run(id);
        const sitzung = lauf.session_id ?? null;
        if (sitzung) {
          await db(env, "fragmal_aufgaben?on_conflict=sitzung", {
            method: "POST",
            headers: { Prefer: "resolution=ignore-duplicates,return=minimal" },
            body: JSON.stringify({ sitzung, nutzer, titel: p.name, plan: id }),
          });
        }
        return { status: 200, daten: { sitzung } };
      }
      if (art === "plan-loeschen") {
        // Auf Wunsch der Person: der Plan endet endgültig, sein eigener Agent
        // auch. Schon gelaufene Aufgaben bleiben in der Liste.
        const d = await b.deployments.archive(id);
        const agentId = typeof d.agent === "string" ? d.agent : d.agent?.id;
        if (agentId && agentId !== await einstellung(env, "agent_id")) await b.agents.archive(agentId).catch(() => {});
        await db(env, `fragmal_plaene?id=eq.${id}`, { method: "DELETE" });
        return { status: 200, daten: { ok: true } };
      }
    }
    return { status: 400, daten: { fehler: "Unbekannte Anfrage." } };
  } catch (fehler) {
    if (fehler instanceof Unklar) return { status: 503, daten: { fehler: fehler.message, spaeter: true } };
    console.error(fehler);
    if (fehler instanceof Anthropic.NotFoundError) return { status: 404, daten: { fehler: "Bei Anthropic gibt es das nicht mehr." } };
    return { status: 502, daten: { fehler: fehler instanceof Anthropic.APIError ? fehlerText(fehler) : String((fehler as Error)?.message ?? fehler).slice(0, 300) } };
  }
}
