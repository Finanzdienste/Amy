/*
 * Der Server-Teil der App: nimmt ein Gespräch entgegen, fragt Claude und
 * schickt die Antwort Stück für Stück zurück.
 *
 * Warum es diesen Teil überhaupt gibt: Der API-Schlüssel darf nie in den
 * Browser. Die App liegt öffentlich auf GitHub Pages, und wer den Schlüssel
 * fände, könnte das Guthaben verbrauchen. Hier liegt er als Secret in
 * Supabase und verlässt den Server nicht.
 *
 * Wer fragen darf, entscheidet ERLAUBTE_NUTZER: eine Liste von Nutzer-IDs aus
 * Supabase Auth. Eine gültige Anmeldung allein reicht nicht, denn im selben
 * Supabase-Projekt könnten sich auch andere Konten anlegen.
 *
 * Die Funktion speichert keine Gespräche. Sie liegen nur auf dem Gerät, auf dem
 * sie geführt werden, und kommen bei jeder Frage vollständig mit. Aufgeschrieben
 * wird nur, was eine Antwort gekostet hat (für die Anzeige des Guthabens).
 */

import Anthropic, { toFile } from "npm:@anthropic-ai/sdk@1.7.0";
import { kostenUSD } from "./kosten.js";
import { aufgabenAnfrage } from "./agenten.ts";

export const MODELL = "claude-opus-5-5";
export const BERATER = "claude-fable-5-2";

/*
 * Die Beta-Funktionen:
 *
 *   server-side-fallback   Lehnt Opus eine Anfrage aus Sicherheitsgründen ab,
 *                          beantwortet ein anderes Modell sie im selben Aufruf,
 *                          statt dass die Antwort einfach leer bleibt.
 *
 *   thinking-binding       Claudes Denkschritte gelten nur im unveränderten
 *                          Gespräch. Sollte sich davor doch etwas geändert
 *                          haben, fallen die betroffenen Denkschritte still
 *                          weg, statt dass die ganze Anfrage scheitert.
 *
 *   advisor-tool           Opus kann bei schwierigen Fragen Fable 5.2 um Rat
 *                          fragen, so oft es das für nötig hält. Den Rat
 *                          liefert die API verschlüsselt; er geht wie alles
 *                          andere unverändert ins Gespräch zurück.
 */
export const BETAS = [
  "server-side-fallback-2026-07-01",
  "thinking-binding-controls-2026-08-01",
  "advisor-tool-2026-03-01",
];

/*
 * Das Werkzeug bleibt in jedem Gespräch Zeichen für Zeichen gleich: Eine
 * Änderung (anderes Modell, anderes caching) gilt als Änderung am Gespräch
 * und kostet die früheren Denkschritte. Keine Grenze für die Zahl der
 * Rückfragen, so gewünscht; gedeckelt ist das Ganze über das Guthaben.
 */
export const WERKZEUGE = [{
  type: "advisor_20260301",
  name: "advisor",
  model: BERATER,
  caching: { type: "ephemeral", ttl: "5m" },
}];

/*
 * Websuche und Seiten lesen, wie bei Claude. Die Werkzeuge laufen bei
 * Anthropic; eine Suche kostet 1 Cent extra, Seiten lesen nur die Tokens.
 * Haiku kennt nur die einfachen Fassungen ohne Filtern per Code.
 */
export const WEB_WERKZEUGE = [
  { type: "web_search_20260318", name: "web_search" },
  { type: "web_fetch_20260318", name: "web_fetch" },
];
export const WEB_WERKZEUGE_EINFACH = [
  { type: "web_search_20250305", name: "web_search" },
  { type: "web_fetch_20250910", name: "web_fetch" },
];

/*
 * Eigene Werkzeuge, die die Funktion selbst ausführt (wie Claudes
 * Erinnerungen und Artefakte):
 *
 *   erinnerung   merkt sich etwas Dauerhaftes über die Person (Tabelle
 *                fragmal_gedaechtnis) oder vergisst es wieder. Neue
 *                Gespräche bekommen die Erinnerungen im Systemtext mit.
 *   artefakt     ein Dokument, Code, eine kleine Webseite oder Grafik, die
 *                die App neben dem Gespräch zeigt. Die Funktion muss dafür
 *                nichts tun; der Inhalt steht im Werkzeugaufruf.
 */
export const ERINNERUNG = {
  name: "erinnerung",
  description:
    "Merkt sich etwas Dauerhaftes über die Person für künftige Gespräche " +
    "(aktion merken) oder vergisst etwas (aktion vergessen, text wie gemerkt). " +
    "Nutze es, wenn die Person dich bittet, dir etwas zu merken oder zu " +
    "vergessen, oder wenn sie etwas erzählt, das in späteren Gesprächen " +
    "wichtig bleibt (Name, Vorlieben, Lebensumstände, laufende Vorhaben). " +
    "Nie für Passwörter, Kontonummern oder Gesundheitsdetails, die sie dir " +
    "nicht ausdrücklich zum Merken gibt. Ein kurzer Satz pro Erinnerung.",
  input_schema: {
    type: "object",
    properties: {
      aktion: { type: "string", enum: ["merken", "vergessen"] },
      text: { type: "string", description: "Die Erinnerung, ein kurzer Satz." },
    },
    required: ["aktion", "text"],
    additionalProperties: false,
  },
  strict: true,
};

export const ARTEFAKT = {
  name: "artefakt",
  description:
    "Zeigt einen eigenständigen Inhalt in einer eigenen Ansicht neben dem " +
    "Gespräch, wie Claudes Artefakte: längere Texte, die man weiterverwendet " +
    "(Briefe, Pläne, Rezepte, Listen), Code, eine kleine Webseite oder " +
    "Grafik. Nicht für kurze Antworten. Ändert die Person ein Artefakt, " +
    "schick es mit demselben titel vollständig neu. Im Gespräch selbst nur " +
    "kurz sagen, was es ist.",
  input_schema: {
    type: "object",
    properties: {
      titel: { type: "string" },
      art: { type: "string", enum: ["dokument", "code", "html", "svg"] },
      sprache: { type: "string", description: "Bei code: die Programmiersprache, sonst leer." },
      inhalt: { type: "string", description: "Markdown bei dokument, sonst der Quelltext." },
    },
    required: ["titel", "art", "sprache", "inhalt"],
    additionalProperties: false,
  },
  strict: true,
  eager_input_streaming: true,
};

/*
 * Ultracode: Claude kann große Aufgaben auf mehrere Helfer verteilen, die
 * gleichzeitig arbeiten (eigene Anfragen an dasselbe Modell, mit Websuche,
 * wenn sie an ist). Die Ergebnisse kommen als Werkzeugergebnis zurück, und
 * Claude fügt sie zu einer Antwort zusammen.
 */
export const MAX_HELFER = 5;
const HELFER_SYSTEM =
  "Du bist ein Helfer in einem Team: Ein anderes Modell hat eine große " +
  "Aufgabe aufgeteilt und dir einen Teil gegeben. Erledige genau diesen " +
  "Auftrag gründlich und gib nur das Ergebnis zurück, vollständig, aber " +
  "ohne Vorrede. Wenn du im Netz suchen kannst, nenne die Quellen mit Link.";
export const HELFER = {
  name: "helfer",
  description:
    "Verteilt eine große Aufgabe auf mehrere Helfer, die gleichzeitig und " +
    "unabhängig voneinander arbeiten (Ultracode). Lohnt sich bei Aufgaben " +
    "mit mehreren klar trennbaren Teilen: mehrere Dinge recherchieren oder " +
    "vergleichen, ein langes Dokument in Abschnitten schreiben, ein Problem " +
    "aus verschiedenen Blickwinkeln prüfen. Nicht für einfache Fragen. Jeder " +
    `Auftrag muss für sich allein verständlich sein; höchstens ${MAX_HELFER} Aufträge.`,
  input_schema: {
    type: "object",
    properties: {
      auftraege: {
        type: "array",
        items: {
          type: "object",
          properties: {
            titel: { type: "string", description: "Ein paar Wörter, was der Helfer tut." },
            auftrag: { type: "string", description: "Der vollständige Auftrag mit allem nötigen Hintergrund." },
          },
          required: ["titel", "auftrag"],
          additionalProperties: false,
        },
      },
    },
    required: ["auftraege"],
    additionalProperties: false,
  },
  strict: true,
};

/*
 * Im Hintergrund: Supabase beendet eine Funktion nach 150 Sekunden (kostenloser
 * Tarif), auch mitten in einer Antwort. Mit viel Aufwand („Sehr hoch“,
 * „Maximal“) braucht Claude oft länger, besonders Fable bei langen Texten
 * (Amy, 18.12.2026: „3 mal Verbindung mitten in der Antwort abgebrochen“).
 * Diese Anfragen gehen deshalb über Anthropics Stapel-Schnittstelle (Message
 * Batches): ohne Zeitgrenze und zum halben Preis, aber ohne Live-Text. Die
 * Funktion legt den Auftrag an und antwortet sofort mit seiner Nummer; die
 * App fragt dann alle paar Sekunden nach (art "hintergrund"), auch nach einem
 * Neustart. Ein Stapel kennt kein fallbacks und keine Ultracode-Helfer.
 */
export const HINTERGRUND_AUFWAENDE = ["xhigh", "max"];
/* Erst live, dann im Hintergrund (Tobi, 21.12.2026: „erst live dann
 * Hintergrund“): Jede Antwort läuft zuerst live. Ist sie nach so vielen
 * Millisekunden nicht fertig, bricht die Funktion sie ab – kurz bevor Supabase
 * sie abwürgt – und legt dieselbe Anfrage als Stapel-Auftrag an. Die App
 * bekommt { t: "hintergrund" } und fragt von da an nach. Der abgebrochene
 * Live-Teil kostet trotzdem und taucht in der Kostenanzeige nur mit den
 * schon fertigen Runden auf. Nur die alte App (ohne „fassung“) bekommt bei
 * „Sehr hoch“ und „Maximal“ noch gleich einen Stapel-Auftrag. Mit Ultracode
 * kein Umstieg: Die Helfer kann ein Stapel nicht ausführen. */
export const UMSTIEG_MS = Number(globalThis.Deno?.env.get("UMSTIEG_MS")) || 120_000;
export const STAPEL_RABATT = 0.5;
export const BETAS_STAPEL = BETAS.filter((b) => !b.startsWith("server-side-fallback"));

/* Code ausführen: Claude rechnet und wertet Dateien in einer abgeschotteten
 * Umgebung bei Anthropic aus (Python mit pandas, matplotlib usw., ohne
 * Internet). Zusammen mit der Websuche kostet das nichts extra, sonst
 * 0,05 $ pro Stunde nach 1 550 freien Stunden im Monat. */
export const CODE = { type: "code_execution_20260521", name: "code_execution" };

/* Die Werkzeuge einer Anfrage – in fester Reihenfolge, damit sie im ganzen
 * Gespräch gleich bleiben, solange niemand etwas umstellt. */
export function werkzeugeFuer(wahl: { modell: string; berater: boolean; websuche: boolean; code?: boolean; gedaechtnis?: boolean; ultracode?: boolean }) {
  const liste: unknown[] = [];
  if (wahl.berater) liste.push(...WERKZEUGE);
  if (wahl.websuche) liste.push(...(/haiku/.test(wahl.modell) ? WEB_WERKZEUGE_EINFACH : WEB_WERKZEUGE));
  if (wahl.code) liste.push(CODE);
  if (wahl.gedaechtnis) liste.push(ERINNERUNG);
  liste.push(ARTEFAKT);
  if (wahl.ultracode) liste.push(HELFER);
  return liste;
}

/* Wie oft Claude in einer Antwort höchstens eigene Werkzeuge aufruft. */
const MAX_WERKZEUGRUNDEN = 8;

/* Wie oft eine pausierte Antwort (pause_turn) höchstens fortgesetzt wird. */
const MAX_FORTSETZUNGEN = 5;

/* Abstand des Herzschlags im Antwortstrom (Tests setzen ihn kürzer). */
export const HERZSCHLAG_MS = Number(globalThis.Deno?.env.get("HERZSCHLAG_MS")) || 10_000;

/* Obergrenze für eine Anfrage. Ein langes Gespräch mit viel Text liegt weit
 * darunter; das hier fängt nur Unsinn ab. */
const MAX_BYTES = 40 * 1024 * 1024; // mit Fotos und PDFs im Gespräch

export type Umgebung = {
  anthropicKey?: string;
  /** Geheimer Schlüssel des Supabase-Projekts, nur für die Tabelle fragmal_kosten. */
  secretKey?: string;
  /** Monatliches API-Guthaben in US-Dollar (Max: 100, Ultra: 200). */
  guthabenUsd?: number;
  /** Tag im Monat, an dem das Guthaben neu beginnt (1–28). */
  abrechnungTag?: number;
  /** Nur für die Tests: lenkt die Anfragen an eine simulierte API. */
  anthropicBaseUrl?: string;
  supabaseUrl: string;
  publishableKey: string;
  erlaubteNutzer: string[];
  erlaubteUrspruenge: string[];
};

export type ProjektDatei = { art?: string; name?: string; medienTyp?: string; daten?: string };

/* Die Dateien eines Projekts als Blöcke vor der ersten Frage – wie Claudes
 * Projektwissen. Sie stehen ganz vorne und bleiben im Gespräch gleich, damit
 * der Zwischenspeicher greift. */
export function projektBloecke(dateien: ProjektDatei[] = []): unknown[] {
  return dateien.flatMap((d) => {
    const daten = String(d?.daten ?? "");
    const name = String(d?.name ?? "Datei").slice(0, 200);
    if (!daten) return [];
    if (d.art === "pdf") return [{ type: "document", source: { type: "base64", media_type: "application/pdf", data: daten }, title: name }];
    if (d.art === "bild") return [{ type: "image", source: { type: "base64", media_type: d.medienTyp || "image/jpeg", data: daten } }];
    if (d.art === "text") return [{ type: "document", source: { type: "text", media_type: "text/plain", data: daten }, title: name }];
    return [];
  });
}

export type Kontext = {
  ueberMich?: string;
  datum?: string;
  /** Beim Anlegen des Gesprächs gewählt; fehlt bei älteren Gesprächen. */
  modell?: string;
  aufwand?: string;
  /** Websuche an (Vorgabe) oder aus; im Eingabefeld unter ＋ umstellbar. */
  websuche?: boolean;
  /** Code ausführen an (Vorgabe) oder aus; im Eingabefeld unter ＋ umstellbar. */
  code?: boolean;
  /** Ultracode: große Aufgaben auf mehrere Helfer verteilen (Vorgabe aus). */
  ultracode?: boolean;
  /** Advisor: Opus 5.5 oder Sonnet 5.5 fragen bei Schwierigem Fable 5.2 (Vorgabe aus). */
  advisor?: boolean;
  /** Gedächtnis an (Vorgabe) oder aus. */
  gedaechtnisAn?: boolean;
  /** Die Erinnerungen beim Anlegen des Gesprächs (festgehalten wie „Über mich“). */
  gedaechtnis?: string[];
  /** Das Projekt, zu dem das Gespräch gehört: Name, Anweisungen, Dateien. */
  projekt?: { name?: string; anweisungen?: string; dateien?: ProjektDatei[] };
};

/*
 * Was in der App wählbar ist (Schlüssel = kontext.modell), wie bei Claude:
 * Opus 5.5, Fable 5.2, Sonnet 5.5 und Haiku 5.5, unter „Weitere Modelle“
 * Opus 5, Sonnet 5 und Opus 4.8. Alles andere fällt auf die Vorgabe zurück.
 * Alle sind gegen die echte API geprüft.
 *
 * Den Advisor (das Modell fragt bei Schwierigem Fable 5.2) schaltet man im
 * Modellmenü ein (kontext.advisor), nur für Opus 5.5 und Sonnet 5.5. Ältere
 * Gespräche, in denen er schon geantwortet hat, behalten das Werkzeug, sonst
 * nähme die API ihren Verlauf nicht mehr an.
 * „claude-opus-5-5-allein“ stammt aus der Zeit mit festem Advisor und ist Opus 5.5.
 * Ultracode gibt es wie bei Claude nur mit den aktuellen Modellen.
 */
export const MODELLE: Record<string, { modell: string; aelter?: boolean }> = {
  [MODELL]: { modell: MODELL },
  "claude-opus-5-5-allein": { modell: MODELL },
  [BERATER]: { modell: BERATER },
  "claude-sonnet-5-5": { modell: "claude-sonnet-5-5" },
  "claude-haiku-5-5": { modell: "claude-haiku-5-5" },
  "claude-opus-5": { modell: "claude-opus-5", aelter: true },
  "claude-sonnet-5": { modell: "claude-sonnet-5", aelter: true },
  "claude-opus-4-8": { modell: "claude-opus-4-8", aelter: true },
};
export const AUFWAENDE = ["low", "medium", "high", "xhigh", "max"];
/** Diese Modelle nehmen Fable 5.2 als Advisor. */
export const MIT_ADVISOR = [MODELL, "claude-sonnet-5-5"];

export function einstellungenAus(kontext: Kontext) {
  const wahl = MODELLE[kontext.modell ?? ""] ?? MODELLE[MODELL];
  const aufwand = AUFWAENDE.includes(kontext.aufwand ?? "") ? kontext.aufwand! : "medium";
  const hintergrund = HINTERGRUND_AUFWAENDE.includes(aufwand);
  return {
    modell: wahl.modell, aufwand, hintergrund,
    berater: kontext.advisor === true && MIT_ADVISOR.includes(wahl.modell),
    websuche: kontext.websuche !== false,
    code: kontext.code !== false,
    gedaechtnis: kontext.gedaechtnisAn !== false,
    ultracode: kontext.ultracode === true && !wahl.aelter && !hintergrund,
  };
}

/*
 * Der Systemtext. Er wird aus dem Kontext gebaut, den die App beim Anlegen
 * eines Gesprächs festhält, und bleibt deshalb während des ganzen Gesprächs
 * Zeichen für Zeichen gleich. Das ist wichtig: Ändert sich der Systemtext
 * mitten im Gespräch, verliert Claude seine früheren Denkschritte, und der
 * Zwischenspeicher bei Anthropic greift nicht mehr.
 *
 * Wer diesen Text ändert, ändert ihn auch für laufende Gespräche. Das geht,
 * kostet aber beim nächsten Mal in jedem dieser Gespräche den Zwischenspeicher.
 */
export function systemText(kontext: Kontext, { berater = true, websuche = false, code = false, gedaechtnis = false, ultracode = false } = {}): string {
  const teile = [
    "Du sprichst mit jemandem über eine kleine private Chat-App. " +
      "Antworte in der Sprache, in der man dir schreibt, und so lang, " +
      "wie die Frage es verlangt: kurz bei kurzen Fragen, gründlich, " +
      "wenn jemand etwas Gründliches braucht.",
    "Die App zeigt Markdown an: Überschriften, Listen, Fett und Kursiv, " +
      "Links, Code und einfache Tabellen.",
    websuche
      ? "Du kannst mit web_search im Internet suchen und mit web_fetch " +
        "Seiten lesen. Tu das, wenn eine Frage aktuelle oder genaue Angaben " +
        "braucht, die du nicht sicher weißt (Nachrichten, Preise, Öffnungszeiten, " +
        "Termine), oder wenn jemand einen Link schickt; sonst antworte aus " +
        "deinem Wissen. Die App zeigt die Quellen unter der Antwort."
      : "In dieser App hast du keinen Zugang zum Internet. Wenn eine Frage " +
        "von Ereignissen nach deinem Wissensstand abhängen könnte, sag das.",
  ];
  if (code) {
    teile.push(
      "Mit code_execution führst du Code aus (Python mit pandas, numpy, " +
        "matplotlib, openpyxl und mehr; ohne Internet). Nutze das für " +
        "Rechnungen, die genau stimmen müssen, und um Dateien auszuwerten, " +
        "die man dir schickt (CSV, Excel, JSON, Text). Diagramme und Dateien, " +
        "die du erzeugst, speicherst du unter /tmp/outputs; die App zeigt " +
        "Bilder in der Antwort und bietet andere Dateien zum Herunterladen an.",
    );
  }
  if (berater) {
    teile.push(
      "Du hast einen Berater, das Werkzeug advisor, ein noch stärkeres " +
        "Modell. Frag ihn, wenn gründliches Nachdenken die Antwort spürbar " +
        "besser macht: knifflige Abwägungen und Entscheidungen, Rechnungen, " +
        "Pläne mit vielen Teilen, Fakten, bei denen du dir unsicher bist. " +
        "Für Plaudereien und einfache Fragen brauchst du ihn nicht.",
    );
  }
  if (gedaechtnis) {
    const erinnerungen = (kontext.gedaechtnis ?? []).map((e) => String(e).trim()).filter(Boolean);
    teile.push(
      "Mit dem Werkzeug erinnerung merkst du dir Dauerhaftes über die Person " +
        "für spätere Gespräche. " +
        (erinnerungen.length
          ? "Das weißt du schon aus früheren Gesprächen:\n<erinnerungen>\n" +
            erinnerungen.map((e) => `- ${e}`).join("\n") + "\n</erinnerungen>"
          : "Bisher hast du dir nichts gemerkt."),
    );
  }
  teile.push(
    "Mit dem Werkzeug artefakt zeigst du längere Inhalte, die man " +
      "weiterverwendet (Briefe, Pläne, Code, kleine Webseiten), in einer " +
      "eigenen Ansicht neben dem Gespräch.",
  );
  if (ultracode) {
    teile.push(
      "Ultracode ist an: Mit dem Werkzeug helfer verteilst du große Aufgaben " +
        "mit mehreren trennbaren Teilen auf Helfer, die gleichzeitig arbeiten, " +
        "und fügst ihre Ergebnisse zu einer guten Antwort zusammen. Einfache " +
        "Fragen beantwortest du wie sonst selbst.",
    );
  }
  const projekt = kontext.projekt;
  if (projekt?.name || projekt?.anweisungen) {
    teile.push(
      `Das Gespräch gehört zum Projekt „${String(projekt.name ?? "").trim()}“.` +
        (String(projekt.anweisungen ?? "").trim()
          ? `\nAnweisungen für dieses Projekt:\n<projekt_anweisungen>\n${String(projekt.anweisungen).trim()}\n</projekt_anweisungen>`
          : ""),
    );
  }
  if (kontext.datum) {
    teile.push(`Das Gespräch hat am ${kontext.datum} begonnen.`);
  }
  const ueberMich = (kontext.ueberMich ?? "").trim();
  if (ueberMich) {
    teile.push(
      "Das hat die Person in den Einstellungen über sich eingetragen:\n" +
        `<ueber_mich>\n${ueberMich}\n</ueber_mich>`,
    );
  }
  return teile.join("\n\n");
}

/*
 * Wie viel vom API-Guthaben „Frag mal“ schon verbraucht hat, für die Anzeige
 * in der App. Die Funktion schreibt nach jeder Antwort auf, was sie ungefähr
 * gekostet hat (Tabelle fragmal_kosten: Zeit, Nutzer-ID, Modell, Betrag, keine
 * Inhalte), und zählt das seit Beginn des Abrechnungsmonats zusammen. Andere
 * Apps am selben API-Zugang (Boxenstopp) melden ihre Kosten über die Funktion
 * api-kosten in dieselbe Tabelle; die Summe ist nach App aufgeteilt.
 */
export function abrechnungsBeginn(jetzt: Date, tag = 1): Date {
  const t = Math.min(Math.max(Math.trunc(tag) || 1, 1), 28);
  const j = jetzt.getUTCFullYear();
  const m = jetzt.getUTCMonth();
  return jetzt.getUTCDate() >= t
    ? new Date(Date.UTC(j, m, t))
    : new Date(Date.UTC(j, m - 1, t));
}

/* Der neue geheime Schlüssel (sb_secret_…) gehört nur in apikey; im Kopf
 * Authorization erwartet Supabase ein JWT. */
export function datenbankKoepfe(env: Umgebung): Record<string, string> {
  return { apikey: env.secretKey!, "Content-Type": "application/json" };
}

/* Kosten eines Stapel-Auftrags genau einmal aufschreiben, auch wenn die App
 * mehrmals nachfragt (Spalte stapel ist eindeutig). true, wenn es das erste
 * Mal war; ohne Tabelle (Tests ohne Schlüssel) immer true. */
async function stapelKostenMerken(env: Umgebung, nutzer: string, modell: string, usd: number, stapel: string): Promise<boolean> {
  if (!env.secretKey) return true;
  const antwort = await fetch(`${env.supabaseUrl}/rest/v1/fragmal_kosten?on_conflict=stapel`, {
    method: "POST",
    headers: { ...datenbankKoepfe(env), Prefer: "return=representation,resolution=ignore-duplicates" },
    body: JSON.stringify({ nutzer, modell, usd: Math.round(usd * 1e6) / 1e6, stapel }),
  });
  if (!antwort.ok) throw new Error(`Kosten merken: HTTP ${antwort.status}`);
  return ((await antwort.json()) ?? []).length > 0;
}

export async function kostenMerken(env: Umgebung, nutzer: string, modell: string, usd: number) {
  if (!env.secretKey || !(usd >= 0)) return;
  try {
    const antwort = await fetch(`${env.supabaseUrl}/rest/v1/fragmal_kosten`, {
      method: "POST",
      headers: { ...datenbankKoepfe(env), Prefer: "return=minimal" },
      body: JSON.stringify({ nutzer, modell, usd: Math.round(usd * 1e6) / 1e6 }),
    });
    if (!antwort.ok) console.error(`Kosten merken: HTTP ${antwort.status}`);
  } catch (fehler) {
    console.error(fehler);
  }
}

/* ---------- Wann die App benutzt wird (Tabelle fragmal_nutzung) ---------- */

/* Tobi, 17.12.2026: „ich will sehen können zu welchen Uhrzeiten Amy die KI app
 * nutzt“. Je angemeldeter Anfrage eine Zeile: Zeit, Nutzer und ob die App
 * geöffnet wurde (art "offen", die Abfrage des Guthabens beim Start und beim
 * Zurückkommen) oder eine Frage kam (art "frage"). Kein Text, kein Modell,
 * keine Datei. Tobis Übersicht „Meine Apps“ liest daraus die Uhrzeiten; in der
 * App steht, dass er das sieht (Neuigkeit „nutzung-1“, Einstellungen).
 *
 * Seit Fassung 23 (29.12.2026, Tobi: „Eigentlich hat sie die app eben
 * benutzt“ – in der Übersicht stand der 27.12.): Die App fragt das Guthaben
 * wirklich beim Zurückkommen ab (bis dahin nur beim Laden der Seite) und alle
 * fünf Minuten, solange sie vorn ist. War sie ohne Netz offen, merkt sie sich
 * die Zeiten und schickt sie mit der nächsten Abfrage als `nachtrag` –
 * nutzungNachtragen() nimmt höchstens 50 aus den letzten 30 Tagen und
 * bestätigt sie in der Antwort (`nachgetragen`: wie viele gespeichert sind).
 * Erst dann vergisst die App sie; ohne Bestätigung (Datenbank hakt, ältere
 * Funktion) schickt sie sie beim nächsten Mal wieder. */
async function nutzungMerken(env: Umgebung, nutzer: string, art: "offen" | "frage") {
  if (!env.secretKey) return;
  try {
    const antwort = await fetch(`${env.supabaseUrl}/rest/v1/fragmal_nutzung`, {
      method: "POST",
      headers: { ...datenbankKoepfe(env), Prefer: "return=minimal" },
      body: JSON.stringify({ nutzer, art }),
    });
    if (!antwort.ok) console.error(`Nutzung merken: HTTP ${antwort.status}`);
  } catch (fehler) {
    console.error(fehler);
  }
}

const NACHTRAG_MAX = 50;
const NACHTRAG_TAGE = 30;

/* Zeiten, zu denen die App ohne Netz offen war: nur gültige ISO-Zeiten (UTC,
 * „…Z“) aus den letzten 30 Tagen, nicht aus der Zukunft, jede einmal. */
export function nachtragZeiten(roh: unknown, jetzt = Date.now()): string[] {
  if (!Array.isArray(roh)) return [];
  const zeiten = new Set<string>();
  for (const x of roh.slice(0, NACHTRAG_MAX)) {
    if (typeof x !== "string" || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/.test(x)) continue;
    const ms = Date.parse(x);
    if (!Number.isFinite(ms) || ms > jetzt + 60_000 || ms < jetzt - NACHTRAG_TAGE * 86_400_000) continue;
    zeiten.add(new Date(ms).toISOString());
  }
  return [...zeiten];
}

/* Gibt zurück, wie viele Zeiten gespeichert sind (0: keine war gültig), oder
 * null, wenn nichts geschickt wurde oder das Speichern nicht geklappt hat. */
async function nutzungNachtragen(env: Umgebung, nutzer: string, roh: unknown): Promise<number | null> {
  if (!Array.isArray(roh) || !env.secretKey) return null;
  const zeiten = nachtragZeiten(roh);
  if (!zeiten.length) return 0;
  try {
    const antwort = await fetch(`${env.supabaseUrl}/rest/v1/fragmal_nutzung`, {
      method: "POST",
      headers: { ...datenbankKoepfe(env), Prefer: "return=minimal" },
      body: JSON.stringify(zeiten.map((zeit) => ({ nutzer, art: "offen", zeit }))),
    });
    if (!antwort.ok) {
      console.error(`Nutzung nachtragen: HTTP ${antwort.status}`);
      return null;
    }
    return zeiten.length;
  } catch (fehler) {
    console.error(fehler);
    return null;
  }
}

/* ---------- Protokoll (Tabelle fragmal_protokoll) ---------- */

/* Tobi, 21.12.2026: „detaillierter loggen wie genau es bei Amy läuft“. Je
 * Frage ein Kennzeichen (lauf) und Ereignisse wie start, erstes-zeichen,
 * laeuft, fertig, fehler, geraet-weg, dazu die Millisekunden seit Beginn.
 * Nie Inhalte: detail ist ein kurzer technischer Text (Anzahl Nachrichten,
 * Größe, Fehlermeldung der API). Steht auch im Funktionsprotokoll. */
export type Protokoll = { nutzer?: string | null; lauf: string; fassung?: string; modell?: string; aufwand?: string; start: number };

export async function protokolliere(env: Umgebung, p: Protokoll, ereignis: string, detail = "") {
  const zeile = {
    nutzer: p.nutzer ?? null, lauf: p.lauf, fassung: p.fassung || null,
    modell: p.modell || null, aufwand: p.aufwand || null,
    ereignis: ereignis.slice(0, 60), ms: Date.now() - p.start, detail: String(detail).slice(0, 500) || null,
  };
  console.log(`protokoll ${JSON.stringify({ ...zeile, nutzer: undefined })}`);
  if (!env.secretKey) return;
  try {
    const antwort = await fetch(`${env.supabaseUrl}/rest/v1/fragmal_protokoll`, {
      method: "POST",
      headers: { ...datenbankKoepfe(env), Prefer: "return=minimal" },
      body: JSON.stringify(zeile),
    });
    if (!antwort.ok) console.error(`Protokoll: HTTP ${antwort.status}`);
  } catch (fehler) {
    console.error(fehler);
  }
}

/* ---------- Gedächtnis (Tabelle fragmal_gedaechtnis) ---------- */

type Erinnerung = { id: number; text: string; zeit: string };

async function erinnerungenVon(env: Umgebung, nutzer: string): Promise<Erinnerung[]> {
  if (!env.secretKey) return [];
  const antwort = await fetch(
    `${env.supabaseUrl}/rest/v1/fragmal_gedaechtnis?nutzer=eq.${encodeURIComponent(nutzer)}&select=id,text,zeit&order=zeit.asc`,
    { headers: datenbankKoepfe(env) },
  );
  if (!antwort.ok) throw new Error(`Gedächtnis lesen: HTTP ${antwort.status}`);
  return await antwort.json();
}

async function erinnerungMerken(env: Umgebung, nutzer: string, text: string) {
  const antwort = await fetch(`${env.supabaseUrl}/rest/v1/fragmal_gedaechtnis`, {
    method: "POST",
    headers: { ...datenbankKoepfe(env), Prefer: "return=minimal" },
    body: JSON.stringify({ nutzer, text }),
  });
  if (!antwort.ok) throw new Error(`Gedächtnis schreiben: HTTP ${antwort.status}`);
}

async function erinnerungLoeschen(env: Umgebung, nutzer: string, bedingung: string): Promise<number> {
  const antwort = await fetch(
    `${env.supabaseUrl}/rest/v1/fragmal_gedaechtnis?nutzer=eq.${encodeURIComponent(nutzer)}&${bedingung}`,
    { method: "DELETE", headers: { ...datenbankKoepfe(env), Prefer: "return=representation" } },
  );
  if (!antwort.ok) throw new Error(`Gedächtnis löschen: HTTP ${antwort.status}`);
  return (await antwort.json()).length;
}

/* Ein eigenes Werkzeug ausführen; gibt den Inhalt des tool_result zurück. */
async function werkzeugAusfuehren(
  env: Umgebung,
  nutzer: string,
  aufruf: { name: string; input: Record<string, unknown> },
  sende: (e: unknown) => void,
): Promise<{ content: string; is_error?: boolean }> {
  if (aufruf.name === "artefakt") return { content: "Das Artefakt wird angezeigt." };
  if (aufruf.name === "erinnerung") {
    const text = String(aufruf.input?.text ?? "").replace(/\s+/g, " ").trim().slice(0, 1000);
    if (!text) return { content: "Leere Erinnerung.", is_error: true };
    if (aufruf.input?.aktion === "vergessen") {
      const weg = await erinnerungLoeschen(env, nutzer, `text=eq.${encodeURIComponent(text)}`);
      if (!weg) return { content: "Dazu gibt es keine Erinnerung mit genau diesem Text.", is_error: true };
      sende({ t: "vergessen", text });
      return { content: "Vergessen." };
    }
    await erinnerungMerken(env, nutzer, text);
    sende({ t: "gemerkt", text });
    return { content: "Gemerkt." };
  }
  return { content: `Unbekanntes Werkzeug ${aufruf.name}.`, is_error: true };
}

async function verbrauch(env: Umgebung): Promise<unknown> {
  if (!env.secretKey) return { verfuegbar: false };
  const seit = abrechnungsBeginn(new Date(), env.abrechnungTag);
  const antwort = await fetch(`${env.supabaseUrl}/rest/v1/rpc/fragmal_kosten_nach_app`, {
    method: "POST",
    headers: datenbankKoepfe(env),
    body: JSON.stringify({ seit: seit.toISOString() }),
  });
  if (!antwort.ok) {
    console.error(`Verbrauch lesen: HTTP ${antwort.status}`);
    return { verfuegbar: false };
  }
  const apps: Record<string, number> = {};
  for (const zeile of (await antwort.json()) ?? []) {
    apps[String(zeile.app)] = Number(zeile.usd) || 0;
  }
  const usd = Object.values(apps).reduce((s, x) => s + x, 0);
  const guthaben = env.guthabenUsd && env.guthabenUsd > 0 ? env.guthabenUsd : 100;
  return {
    verfuegbar: true,
    usd,
    apps,
    guthaben,
    prozent: Math.round((usd / guthaben) * 1000) / 10,
    seit: seit.toISOString().slice(0, 10),
  };
}

function corsKoepfe(req: Request, env: Umgebung): Record<string, string> {
  const herkunft = req.headers.get("origin") ?? "";
  const erlaubt = env.erlaubteUrspruenge.includes(herkunft)
    ? herkunft
    : env.erlaubteUrspruenge[0] ?? "";
  return {
    "Access-Control-Allow-Origin": erlaubt,
    "Access-Control-Allow-Headers":
      "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    "Access-Control-Max-Age": "86400",
    "Vary": "Origin",
  };
}

function json(
  status: number,
  daten: unknown,
  koepfe: Record<string, string>,
): Response {
  return new Response(JSON.stringify(daten), {
    status,
    headers: { ...koepfe, "Content-Type": "application/json; charset=utf-8" },
  });
}

/* Fragt Supabase Auth, wem das Token gehört. Supabase selbst entscheidet, ob
 * es gültig ist; abgelaufene oder gefälschte Tokens kommen mit 401 zurück. */
async function nutzerZumToken(
  token: string,
  env: Umgebung,
): Promise<{ id: string } | null> {
  const antwort = await fetch(`${env.supabaseUrl}/auth/v1/user`, {
    headers: { Authorization: `Bearer ${token}`, apikey: env.publishableKey },
  });
  if (!antwort.ok) return null;
  const nutzer = await antwort.json();
  return typeof nutzer?.id === "string" ? { id: nutzer.id } : null;
}

type Nachricht = { role: "user" | "assistant"; content: unknown };

/* Hochgeladene Dateien (container_upload) tragen in der App ihren Namen mit;
 * die API kennt das Feld nicht. */
export function ohneDateinamen(nachrichten: Nachricht[]): { nachrichten: Nachricht[]; mitDateien: boolean; mitBerater: boolean } {
  let mitDateien = false;
  const mitBerater = nachrichten.some((n) =>
    Array.isArray(n.content) &&
    (n.content as { type?: string; name?: string }[]).some((b) => b?.type === "advisor_tool_result" || (b?.type === "server_tool_use" && b.name === "advisor"))
  );
  const neu = nachrichten.map((n) => {
    if (!Array.isArray(n.content)) return n;
    return {
      ...n,
      content: (n.content as { type?: string; file_id?: string }[]).map((b) => {
        if (b?.type !== "container_upload") return b;
        mitDateien = true;
        return { type: "container_upload", file_id: b.file_id };
      }),
    };
  });
  return { nachrichten: neu, mitDateien, mitBerater };
}

/* Die Dateien, die Code in einer Antwort erzeugt hat (Diagramme, Tabellen). */
export function erzeugteDateien(inhalt: unknown[]): string[] {
  const ids: string[] = [];
  for (const b of inhalt as { type?: string; content?: { content?: { file_id?: string }[] } }[]) {
    if (!/code_execution_tool_result$/.test(b?.type ?? "")) continue;
    for (const d of b.content?.content ?? []) {
      if (typeof d?.file_id === "string" && !ids.includes(d.file_id)) ids.push(d.file_id);
    }
  }
  return ids;
}

function base64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(s);
}

/* Höchstens so viele erzeugte Dateien pro Antwort, je höchstens so groß. */
const MAX_DATEIEN = 10;
const MAX_DATEI_BYTES = 8 * 1024 * 1024;
const MAX_DATEIEN_GESAMT = 20 * 1024 * 1024;
/* Hochladen zum Auswerten: CSV, Excel und Ähnliches, höchstens 20 MB. */
const MAX_HOCHLADEN_BYTES = 20 * 1024 * 1024;

/* Was der Code in einer Antwort erzeugt hat, holt die Funktion gleich ab: Die
 * App zeigt es an und speichert es mit dem Gespräch. */
async function dateienHolen(client: Anthropic, neue: { role: string; content: unknown[] }[]) {
  const dateien: Record<string, unknown>[] = [];
  let gesamt = 0;
  for (const id of neue.flatMap((n) => n.role === "assistant" ? erzeugteDateien(n.content) : []).slice(0, MAX_DATEIEN)) {
    try {
      const meta = await client.files.retrieveMetadata(id);
      const name = String(meta.filename ?? "datei").split("/").pop() || "datei";
      const eintrag: Record<string, unknown> = { file_id: id, name, medienTyp: meta.mime_type || "application/octet-stream" };
      if (Number(meta.size_bytes ?? 0) <= MAX_DATEI_BYTES) {
        const bytes = new Uint8Array(await (await client.files.download(id)).arrayBuffer());
        if (bytes.length <= MAX_DATEI_BYTES && gesamt + bytes.length <= MAX_DATEIEN_GESAMT) {
          eintrag.daten = base64(bytes);
          gesamt += bytes.length;
        }
      }
      dateien.push(eintrag);
    } catch (fehler) {
      console.error(fehler);
    }
  }
  return dateien;
}

/*
 * Wie weit ein Stapel-Auftrag ist. Läuft er noch: { status: "laeuft" }. Ist er
 * fertig, sieht die Antwort aus wie „fertig“ im Antwortstrom, dazu status
 * "fertig" oder "weiter". "weiter" heißt: Claude hat ein eigenes Werkzeug
 * benutzt (die Funktion hat es schon ausgeführt) oder pausiert; die App hängt
 * die Nachrichten an und schickt das Gespräch gleich wieder los.
 */
async function hintergrundErgebnis(client: Anthropic, env: Umgebung, nutzer: string, stapel: string): Promise<Record<string, unknown>> {
  const stand = await client.beta.messages.batches.retrieve(stapel, { betas: BETAS_STAPEL });
  if (stand.processing_status !== "ended") return { status: "laeuft" };
  // deno-lint-ignore no-explicit-any
  let ergebnis: any = null;
  for await (const zeile of await client.beta.messages.batches.results(stapel, { betas: BETAS_STAPEL })) {
    ergebnis = zeile.result;
  }
  if (ergebnis?.type === "canceled") return { status: "fehler", text: "Abgebrochen." };
  if (ergebnis?.type === "expired") return { status: "fehler", text: "Der Auftrag hat zu lange gedauert. Bitte noch einmal fragen." };
  if (ergebnis?.type !== "succeeded") {
    const text = String(ergebnis?.error?.error?.message ?? "");
    return { status: "fehler", text: /credit balance/i.test(text) ? "Das API-Guthaben ist für diesen Monat aufgebraucht." : `Die Anfrage wurde abgelehnt: ${text || "unbekannter Fehler"}` };
  }
  const nachricht = ergebnis.message;
  const kosten = kostenUSD(nachricht.usage, nachricht.model) * STAPEL_RABATT;
  const erstesMal = await stapelKostenMerken(env, nutzer, nachricht.model, kosten, stapel);
  const neue: { role: string; content: unknown[] }[] = [{ role: "assistant", content: nachricht.content }];
  const ereignisse: unknown[] = [];
  let status = "fertig";
  if (nachricht.stop_reason === "tool_use") {
    const ergebnisse = [];
    for (const a of (nachricht.content as { type: string; id: string; name: string; input: Record<string, unknown> }[]).filter((b) => b.type === "tool_use")) {
      let e: { content: string; is_error?: boolean };
      try {
        // Fragt die App ein zweites Mal nach, ist das schon erledigt.
        e = erstesMal ? await werkzeugAusfuehren(env, nutzer, a, (x) => ereignisse.push(x)) : { content: "Erledigt." };
      } catch (fehler) {
        console.error(fehler);
        e = { content: "Das ging gerade nicht.", is_error: true };
      }
      ergebnisse.push({ type: "tool_result", tool_use_id: a.id, ...e });
    }
    neue.push({ role: "user", content: ergebnisse });
    status = "weiter";
  } else if (nachricht.stop_reason === "pause_turn") {
    status = "weiter";
  }
  const dateien = await dateienHolen(client, neue);
  const c = nachricht.container as { id?: string; expires_at?: string } | null | undefined;
  return {
    status,
    inhalt: nachricht.content,
    nachrichten: neue,
    stop: nachricht.stop_reason,
    modell: nachricht.model,
    nutzung: nachricht.usage,
    rabatt: STAPEL_RABATT,
    ...(ereignisse.length ? { ereignisse } : {}),
    ...(c?.id ? { container: c.id, containerBis: c.expires_at ?? null } : {}),
    ...(dateien.length ? { dateien } : {}),
  };
}

function pruefeNachrichten(wert: unknown, fortsetzen = false): Nachricht[] | string {
  if (!Array.isArray(wert) || wert.length === 0) {
    return "Es fehlen die Nachrichten.";
  }
  for (const n of wert) {
    if (!n || (n.role !== "user" && n.role !== "assistant")) {
      return "Eine Nachricht hat keine gültige Rolle.";
    }
    if (typeof n.content !== "string" && !Array.isArray(n.content)) {
      return "Eine Nachricht hat keinen gültigen Inhalt.";
    }
  }
  if (wert[0].role !== "user" || (wert[wert.length - 1].role !== "user" && !fortsetzen)) {
    return "Das Gespräch muss mit einer Frage beginnen und enden.";
  }
  return wert as Nachricht[];
}

export function erstelleHandler(env: Umgebung) {
  const client = env.anthropicKey
    ? new Anthropic({
      apiKey: env.anthropicKey,
      ...(env.anthropicBaseUrl ? { baseURL: env.anthropicBaseUrl } : {}),
    })
    : null;

  return async function handler(req: Request): Promise<Response> {
    const cors = corsKoepfe(req, env);
    const prot: Protokoll = { lauf: crypto.randomUUID().slice(0, 8), start: Date.now() };

    if (req.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: cors });
    }
    if (req.method !== "POST") {
      return json(405, { fehler: "Nur POST." }, cors);
    }

    const token = (req.headers.get("authorization") ?? "")
      .match(/^Bearer\s+(\S+)$/i)?.[1];
    if (!token) {
      return json(401, { fehler: "Bitte zuerst anmelden." }, cors);
    }
    const nutzer = await nutzerZumToken(token, env);
    if (!nutzer) {
      await protokolliere(env, prot, "anmeldung-abgelaufen");
      return json(401, {
        fehler: "Die Anmeldung ist abgelaufen. Bitte neu anmelden.",
      }, cors);
    }
    if (!env.erlaubteNutzer.includes(nutzer.id)) {
      console.warn(`Nicht freigeschaltet: ${nutzer.id}`);
      return json(403, {
        fehler: "Dieses Konto ist für die App nicht freigeschaltet.",
      }, cors);
    }

    const roh = await req.text();
    if (roh.length > MAX_BYTES) {
      return json(413, { fehler: "Das Gespräch ist zu lang." }, cors);
    }
    let eingabe: { art?: string; nachrichten?: unknown; kontext?: Kontext };
    try {
      eingabe = JSON.parse(roh);
    } catch {
      return json(400, { fehler: "Die Anfrage ist kein gültiges JSON." }, cors);
    }

    prot.nutzer = nutzer.id;
    prot.fassung = String((eingabe as { fassung?: unknown }).fassung ?? "").slice(0, 12);

    // Was die App selbst meldet (Abbrüche, Fehler), ohne Inhalte
    if (eingabe.art === "protokoll") {
      const m = eingabe as { lauf?: unknown; ereignis?: unknown; detail?: unknown; modell?: unknown; aufwand?: unknown };
      prot.lauf = String(m.lauf ?? prot.lauf).slice(0, 12);
      prot.modell = String(m.modell ?? "").slice(0, 40);
      prot.aufwand = String(m.aufwand ?? "").slice(0, 10);
      await protokolliere(env, prot, `app:${String(m.ereignis ?? "meldung")}`, String(m.detail ?? ""));
      return json(200, { ok: true }, cors);
    }

    // Seit 17.12.2026: wann die App offen war und wann gefragt wurde (nur die Zeit).
    let nachgetragen: number | null = null;
    if (eingabe.art === "verbrauch") {
      await nutzungMerken(env, nutzer.id, "offen");
      nachgetragen = await nutzungNachtragen(env, nutzer.id, (eingabe as { nachtrag?: unknown }).nachtrag);
    } else if ((!eingabe.art && (eingabe as { fortsetzen?: unknown }).fortsetzen !== true) || eingabe.art === "aufgabe-start") await nutzungMerken(env, nutzer.id, "frage");

    if (eingabe.art === "gedaechtnis" || eingabe.art === "gedaechtnis-vergessen") {
      try {
        const id = Number((eingabe as { id?: unknown }).id);
        if (eingabe.art === "gedaechtnis-vergessen") {
          if (Number.isInteger(id)) await erinnerungLoeschen(env, nutzer.id, `id=eq.${id}`);
          else await erinnerungLoeschen(env, nutzer.id, "id=gt.0");
        }
        return json(200, { erinnerungen: await erinnerungenVon(env, nutzer.id) }, cors);
      } catch (fehler) {
        console.error(fehler);
        return json(502, { fehler: "Das Gedächtnis ist gerade nicht erreichbar." }, cors);
      }
    }

    if (eingabe.art === "verbrauch") {
      // Nur wenn ein Nachtrag kam und gespeichert ist: die Bestätigung für die App
      const dazu = nachgetragen === null ? {} : { nachgetragen };
      try {
        return json(200, { ...(await verbrauch(env)), ...dazu }, cors);
      } catch (fehler) {
        console.error(fehler);
        return json(200, { verfuegbar: false, ...dazu }, cors);
      }
    }

    if (!client) {
      return json(500, {
        fehler:
          "Der API-Schlüssel fehlt noch. Er gehört als Secret ANTHROPIC_API_KEY in die Supabase-Funktion.",
      }, cors);
    }
    // Agenten (Bereich Code) und geplante Aufgaben: agenten.ts
    const aufgabe = await aufgabenAnfrage(String(eingabe.art ?? ""), eingabe, client, env, nutzer.id);
    if (aufgabe) {
      if (eingabe.art === "aufgabe-start" || aufgabe.status >= 400) {
        await protokolliere(env, prot, String(eingabe.art), aufgabe.status >= 400 ? String((aufgabe.daten as { fehler?: unknown })?.fehler ?? "") : aufgabe.hinweis);
      }
      return json(aufgabe.status, aufgabe.daten, cors);
    }
    if (eingabe.art === "hintergrund" || eingabe.art === "hintergrund-abbrechen") {
      const stapel = String((eingabe as { stapel?: unknown }).stapel ?? "");
      if (!/^msgbatch_[A-Za-z0-9]+$/.test(stapel)) return json(400, { fehler: "Unbekannter Auftrag." }, cors);
      prot.lauf = stapel.slice(-8);
      try {
        if (eingabe.art === "hintergrund-abbrechen") {
          await client.beta.messages.batches.cancel(stapel, { betas: BETAS_STAPEL });
          await protokolliere(env, prot, "stapel-abgebrochen");
          return json(200, { status: "abgebrochen" }, cors);
        }
        const stand = await hintergrundErgebnis(client, env, nutzer.id, stapel);
        if (stand.status !== "laeuft") {
          await protokolliere(env, { ...prot, modell: String(stand.modell ?? "") }, `stapel-${stand.status}`,
            stand.status === "fehler" ? String(stand.text) : `stop=${stand.stop} aus=${(stand.nutzung as { output_tokens?: number })?.output_tokens ?? "?"}`);
        }
        return json(200, stand, cors);
      } catch (fehler) {
        console.error(fehler);
        await protokolliere(env, prot, "stapel-abfrage-fehler", fehlerText(fehler));
        if (fehler instanceof Anthropic.NotFoundError) {
          return json(200, { status: "fehler", text: "Den Auftrag gibt es nicht mehr. Bitte noch einmal fragen." }, cors);
        }
        return json(502, { fehler: fehlerText(fehler) }, cors);
      }
    }

    if (eingabe.art === "datei-hochladen") {
      const d = eingabe as { name?: unknown; medienTyp?: unknown; daten?: unknown };
      const name = String(d.name ?? "Datei").replace(/[\\/]/g, "_").slice(0, 200) || "Datei";
      let bytes: Uint8Array;
      try {
        bytes = Uint8Array.from(atob(String(d.daten ?? "")), (c) => c.charCodeAt(0));
      } catch {
        return json(400, { fehler: "Die Datei ist nicht lesbar angekommen." }, cors);
      }
      if (!bytes.length) return json(400, { fehler: "Die Datei ist leer." }, cors);
      if (bytes.length > MAX_HOCHLADEN_BYTES) {
        return json(413, { fehler: `Die Datei ist zu groß (höchstens ${MAX_HOCHLADEN_BYTES / 1024 / 1024} MB).` }, cors);
      }
      try {
        const typ = String(d.medienTyp ?? "") || "application/octet-stream";
        const datei = await client.files.upload({ file: await toFile(bytes, name, { type: typ }) });
        return json(200, { file_id: datei.id, name }, cors);
      } catch (fehler) {
        console.error(fehler);
        return json(502, { fehler: fehlerText(fehler) }, cors);
      }
    }

    const geprueft = pruefeNachrichten(eingabe.nachrichten, (eingabe as { fortsetzen?: unknown }).fortsetzen === true);
    if (typeof geprueft === "string") {
      await protokolliere(env, prot, "abgelehnt", geprueft);
      return json(400, { fehler: geprueft }, cors);
    }
    const { nachrichten, mitDateien, mitBerater } = ohneDateinamen(geprueft);

    // Projektdateien vor die erste Frage
    const vorne = projektBloecke(eingabe.kontext?.projekt?.dateien);
    if (vorne.length) {
      const erste = nachrichten[0].content;
      nachrichten.splice(0, 1, {
        role: "user",
        content: [...vorne, ...(typeof erste === "string" ? [{ type: "text", text: erste }] : erste as unknown[])],
      });
    }

    const wahl = einstellungenAus(eingabe.kontext ?? {});
    prot.modell = wahl.modell;
    prot.aufwand = wahl.aufwand;
    const beschreibung = `nachrichten=${geprueft.length} kb=${Math.round(roh.length / 1024)} web=${wahl.websuche} code=${wahl.code} ultracode=${wahl.ultracode}${(eingabe as { fortsetzen?: unknown }).fortsetzen === true ? " fortsetzen" : ""}`;
    // Hochgeladene Dateien gehen nur mit Code ausführen
    if (mitDateien) wahl.code = true;
    // Hat der Advisor in diesem Gespräch schon geantwortet, bleibt er dabei
    if (mitBerater && MIT_ADVISOR.includes(wahl.modell)) wahl.berater = true;
    // Die Umgebung vom letzten Mal: Dateien und Variablen sind dann noch da.
    let container = wahl.code && /^container_[A-Za-z0-9]+$/.test(String((eingabe as { container?: unknown }).container ?? ""))
      ? String((eingabe as { container?: unknown }).container)
      : null;
    // Wann die Umgebung abläuft; die App schickt sie danach nicht mehr mit,
    // denn eine abgelaufene nimmt die API stillschweigend nicht an.
    let containerBis: string | null = null;
    const system = [{ type: "text", text: systemText(eingabe.kontext ?? {}, wahl) }];
    const werkzeuge = werkzeugeFuer(wahl);
    const parameter = (verlauf: unknown[]) => ({
        model: wahl.modell,
        max_tokens: 64000,
        // deno-lint-ignore no-explicit-any
        system: system as any,
        // deno-lint-ignore no-explicit-any
        messages: verlauf as any,
        // deno-lint-ignore no-explicit-any
        ...(werkzeuge.length ? { tools: werkzeuge as any } : {}),
        ...(container ? { container } : {}),
        thinking: {
          type: "adaptive",
          // Eine Zusammenfassung der Gedanken, zum Aufklappen in der App wie
          // bei Claude. Gedacht und bezahlt wird gleich viel.
          display: "summarized",
          block_binding: { prefix_mismatch_behavior: "drop_block" },
        },
        output_config: { effort: wahl.aufwand as "medium" },
        // Merkt sich den Gesprächsanfang bei Anthropic für ein paar Minuten.
        // Die nächste Frage im selben Gespräch kostet dann für den bekannten
        // Teil nur einen Bruchteil.
        cache_control: { type: "ephemeral" },
      });
    const anfrage = (verlauf: unknown[]) =>
      // deno-lint-ignore no-explicit-any
      client.beta.messages.stream({ ...parameter(verlauf), betas: BETAS, fallbacks: "default" } as any);

    // Alte App und viel Aufwand: gleich als Stapel-Auftrag, die App fragt nach.
    if (wahl.hintergrund && !prot.fassung) {
      try {
        const stapel = await client.beta.messages.batches.create({
          // deno-lint-ignore no-explicit-any
          requests: [{ custom_id: "antwort", params: parameter(nachrichten) as any }],
          betas: BETAS_STAPEL,
        });
        prot.lauf = stapel.id.slice(-8);
        await protokolliere(env, prot, "stapel-angelegt", beschreibung);
        return json(200, { hintergrund: stapel.id }, cors);
      } catch (fehler) {
        console.error(fehler);
        await protokolliere(env, prot, "stapel-fehler", fehlerText(fehler));
        return json(502, { fehler: fehlerText(fehler) }, cors);
      }
    }

    // Ultracode: jeder Helfer ist eine eigene Anfrage an dasselbe Modell.
    const helferAbbruch = new AbortController();
    const helferArbeiten = async (
      auftraege: { titel?: unknown; auftrag?: unknown }[],
      sende: (e: unknown) => void,
      nutzungen: unknown[],
    ): Promise<{ content: string; is_error?: boolean }> => {
      const liste = (Array.isArray(auftraege) ? auftraege : [])
        .map((a) => ({ titel: String(a?.titel ?? "").slice(0, 200), auftrag: String(a?.auftrag ?? "") }))
        .filter((a) => a.auftrag.trim())
        .slice(0, MAX_HELFER);
      if (!liste.length) return { content: "Keine Aufträge.", is_error: true };
      sende({ t: "helfer", n: liste.length });
      const web = wahl.websuche ? (/haiku/.test(wahl.modell) ? WEB_WERKZEUGE_EINFACH : WEB_WERKZEUGE) : [];
      const ergebnisse = await Promise.all(liste.map(async (a) => {
        try {
          const verlauf: unknown[] = [{ role: "user", content: a.auftrag }];
          let inhalt: { type: string; text?: string }[] = [];
          for (let runde = 0; runde <= MAX_FORTSETZUNGEN; runde++) {
            const s = client.beta.messages.stream({
              model: wahl.modell,
              max_tokens: 32000,
              system: HELFER_SYSTEM + (eingabe.kontext?.datum ? ` Heute ist der ${eingabe.kontext.datum}.` : ""),
              // deno-lint-ignore no-explicit-any
              messages: [...verlauf, ...(inhalt.length ? [{ role: "assistant", content: inhalt }] : [])] as any,
              // deno-lint-ignore no-explicit-any
              ...(web.length ? { tools: web as any } : {}),
              thinking: { type: "adaptive" },
              output_config: { effort: wahl.aufwand as "medium" },
              betas: BETAS,
              fallbacks: "default",
            }, { signal: helferAbbruch.signal });
            const m = await s.finalMessage();
            nutzungen.push(m.usage);
            inhalt = [...inhalt, ...(m.content as { type: string; text?: string }[])];
            if (m.stop_reason !== "pause_turn") break;
          }
          const text = inhalt.filter((b) => b.type === "text").map((b) => b.text).join("").trim();
          return `## ${a.titel}\n\n${text.slice(0, 40_000) || "(kein Ergebnis)"}`;
        } catch (fehler) {
          if (!helferAbbruch.signal.aborted) console.error(fehler);
          return `## ${a.titel}\n\n(Dieser Helfer ist gescheitert.)`;
        } finally {
          sende({ t: "helfer-fertig" });
        }
      }));
      return { content: ergebnisse.join("\n\n") };
    };

    let stream: ReturnType<typeof anfrage> | null = null;
    let abgebrochen = false;
    let umstieg = false;
    let umstiegUhr: ReturnType<typeof setTimeout> | undefined;
    let zeichen = 0;
    let erstes = false;
    const merk = (ereignis: string, detail = "") => {
      protokolliere(env, prot, ereignis, detail).catch(() => {});
    };
    merk("start", beschreibung);
    // Alle 30 Sekunden: lebt noch, so viel ist angekommen. Hört das auf, ohne
    // dass fertig/fehler/geraet-weg kommt, hat Supabase die Funktion beendet.
    const lebt = setInterval(() => merk("laeuft", `zeichen=${zeichen}`), 30_000);
    const kodierer = new TextEncoder();
    const body = new ReadableStream<Uint8Array>({
      async start(controller) {
        // Nach einem Abbruch ist der Strom zu; dann still nichts mehr senden.
        const sende = (ereignis: unknown) => {
          if (abgebrochen) return;
          controller.enqueue(
            kodierer.encode(`data: ${JSON.stringify(ereignis)}\n\n`),
          );
        };
        // Herzschlag: Während Claude lange nachdenkt oder den Berater fragt,
        // kommt oft lange nichts. Ein Kommentar alle paar Sekunden hält die
        // Verbindung offen, damit sie unterwegs niemand als tot abbaut.
        const herz = setInterval(() => {
          if (abgebrochen) return;
          try {
            controller.enqueue(kodierer.encode(": ping\n\n"));
          } catch {
            // Strom schon zu
          }
        }, HERZSCHLAG_MS);
        // Was schon fertig ist (Werkzeugrunden), geht mit in den Stapel-Auftrag
        const neue: { role: string; content: unknown[] }[] = [];
        const nutzungen: unknown[] = [];
        if (!wahl.ultracode) {
          umstiegUhr = setTimeout(() => {
            umstieg = true;
            stream?.abort();
          }, Math.max(0, UMSTIEG_MS - (Date.now() - prot.start)));
        }
        try {
          // Mit Werkzeugen auf dem Server kann eine Antwort pausieren
          // (pause_turn). Dann geht das bisher Geschriebene als Antwort mit,
          // und die API macht dort weiter. Die Teile werden am Ende zu einer
          // Antwort zusammengesetzt; aufeinanderfolgende Antworten fasst die
          // API ohnehin zu einer zusammen.
          // Eigene Werkzeuge (erinnerung, artefakt) führt die Funktion aus und
          // fragt dann weiter; ihre Aufrufe und Ergebnisse gehören als eigene
          // Nachrichten ins Gespräch und gehen in „fertig“ mit zurück.
          let inhalt: unknown[] = [];
          let nachricht;
          let pausen = 0;
          let werkzeugrunden = 0;
          for (;;) {
            const verlauf = [
              ...nachrichten,
              ...neue,
              ...(inhalt.length ? [{ role: "assistant", content: inhalt }] : []),
            ];
            stream = anfrage(verlauf);
            if (abgebrochen || umstieg) stream.abort();
            try {
            for await (const ereignis of stream) {
              if (ereignis.type === "content_block_start") {
                const block = ereignis.content_block as { type: string; name?: string };
                if (block.type === "thinking") sende({ t: "denkt" });
                if (block.type === "server_tool_use" && block.name === "advisor") {
                  sende({ t: "berater" });
                }
                if (block.type === "server_tool_use" && block.name === "web_search") sende({ t: "sucht" });
                if (block.type === "server_tool_use" && block.name === "web_fetch") sende({ t: "liest" });
                if (block.type === "tool_use" && block.name === "artefakt") sende({ t: "artefakt" });
                if (block.type === "server_tool_use" && /code_execution$/.test(block.name ?? "")) sende({ t: "rechnet" });
              } else if (ereignis.type === "content_block_delta") {
                if (!erstes) {
                  erstes = true;
                  merk("erstes-zeichen");
                }
                if (ereignis.delta.type === "text_delta") {
                  zeichen += ereignis.delta.text.length;
                  sende({ t: "text", d: ereignis.delta.text });
                } else if (ereignis.delta.type === "thinking_delta") {
                  sende({ t: "gedanke", d: ereignis.delta.thinking });
                }
              } else if ((ereignis as { type: string }).type === "ping" && !abgebrochen) {
                // Hält die Verbindung offen, während Claude nachdenkt.
                controller.enqueue(kodierer.encode(": ping\n\n"));
              }
            }
            } catch (fehler) {
              // Die Umgebung vom letzten Mal ist abgelaufen: mit einer neuen weiter
              if (container && fehler instanceof Anthropic.BadRequestError && /container/i.test(String(fehler.message))) {
                container = null;
                continue;
              }
              throw fehler;
            }
            nachricht = await stream.finalMessage();
            const c = (nachricht as { container?: { id?: string; expires_at?: string } | null }).container;
            if (c?.id) {
              container = c.id;
              containerBis = c.expires_at ?? null;
            }
            inhalt.push(...nachricht.content);
            nutzungen.push(nachricht.usage);
            if (nachricht.stop_reason === "pause_turn" && pausen < MAX_FORTSETZUNGEN) {
              pausen++;
              continue;
            }
            if (nachricht.stop_reason === "tool_use") {
              const aufrufe = (inhalt as { type: string; id: string; name: string; input: Record<string, unknown> }[])
                .filter((b) => b.type === "tool_use");
              const ergebnisse = [];
              for (const a of aufrufe) {
                let ergebnis: { content: string; is_error?: boolean };
                try {
                  ergebnis = a.name === "helfer"
                    ? await helferArbeiten(a.input?.auftraege as { titel?: unknown; auftrag?: unknown }[], sende, nutzungen)
                    : await werkzeugAusfuehren(env, nutzer.id, a, sende);
                } catch (fehler) {
                  console.error(fehler);
                  ergebnis = { content: "Das ging gerade nicht.", is_error: true };
                }
                ergebnisse.push({ type: "tool_result", tool_use_id: a.id, ...ergebnis });
              }
              neue.push({ role: "assistant", content: inhalt }, { role: "user", content: ergebnisse });
              inhalt = [];
              if (++werkzeugrunden <= MAX_WERKZEUGRUNDEN) continue;
            }
            break;
          }
          if (inhalt.length) neue.push({ role: "assistant", content: inhalt });
          clearTimeout(umstiegUhr);
          const nutzung = nutzungen.length === 1 ? nutzungen[0] : nutzungen;
          // Was der Code erzeugt hat, holt die Funktion gleich ab: Die App
          // zeigt es an und speichert es mit dem Gespräch.
          const dateien = await dateienHolen(client, neue);
          sende({
            t: "fertig",
            inhalt: neue.at(-1)?.role === "assistant" ? neue.at(-1)!.content : [],
            nachrichten: neue,
            stop: nachricht.stop_reason,
            modell: nachricht.model,
            nutzung,
            ...(container ? { container, containerBis } : {}),
            ...(dateien.length ? { dateien } : {}),
          });
          await kostenMerken(env, nutzer.id, nachricht.model, kostenUSD(nutzung, nachricht.model));
          merk("fertig", `stop=${nachricht.stop_reason} modell=${nachricht.model} zeichen=${zeichen} runden=${nutzungen.length}`);
        } catch (fehler) {
          if (umstieg && !abgebrochen) {
            // Zu lang für live: dieselbe Anfrage im Hintergrund, ohne den
            // abgebrochenen Teil. Fertige Werkzeugrunden gehen mit.
            try {
              if (nutzungen.length) {
                await kostenMerken(env, nutzer.id, wahl.modell, nutzungen.reduce<number>((s, n) => s + kostenUSD(n, wahl.modell), 0));
              }
              const stapel = await client.beta.messages.batches.create({
                // deno-lint-ignore no-explicit-any
                requests: [{ custom_id: "antwort", params: parameter([...nachrichten, ...neue]) as any }],
                betas: BETAS_STAPEL,
              });
              merk("umstieg", `stapel=${stapel.id.slice(-8)} zeichen=${zeichen} runden=${nutzungen.length}`);
              sende({ t: "hintergrund", stapel: stapel.id, nachrichten: neue });
            } catch (f) {
              console.error(f);
              merk("stapel-fehler", fehlerText(f));
              sende({ t: "fehler", text: fehlerText(f) });
            }
            return;
          }
          if (!abgebrochen) {
            console.error(fehler);
            merk("fehler", fehlerText(fehler));
          }
          sende({ t: "fehler", text: fehlerText(fehler) });
        } finally {
          clearTimeout(umstiegUhr);
          clearInterval(herz);
          clearInterval(lebt);
          if (!abgebrochen) controller.close();
        }
      },
      cancel() {
        // Die App hat auf „Stopp“ gedrückt oder ist weg: Claude nicht weiter
        // schreiben lassen, das kostet sonst weiter.
        abgebrochen = true;
        clearInterval(lebt);
        clearTimeout(umstiegUhr);
        merk("geraet-weg", `zeichen=${zeichen}`);
        stream?.abort();
        helferAbbruch.abort();
      },
    });

    return new Response(body, {
      headers: {
        ...cors,
        "Content-Type": "text/event-stream; charset=utf-8",
        "Cache-Control": "no-cache",
      },
    });
  };
}

export function fehlerText(fehler: unknown): string {
  if (fehler instanceof Anthropic.AuthenticationError) {
    return "Der API-Schlüssel wird nicht angenommen. Bitte in Supabase prüfen.";
  }
  if (fehler instanceof Anthropic.RateLimitError) {
    return "Gerade zu viele Anfragen. Bitte in einer Minute noch einmal.";
  }
  if (fehler instanceof Anthropic.BadRequestError) {
    const text = String(fehler.message ?? "");
    if (/credit balance/i.test(text)) {
      return "Das API-Guthaben ist für diesen Monat aufgebraucht.";
    }
    return `Die Anfrage wurde abgelehnt: ${text}`;
  }
  if (fehler instanceof Anthropic.InternalServerError) {
    return "Bei Anthropic hakt es gerade. Bitte gleich noch einmal versuchen.";
  }
  if (fehler instanceof Anthropic.APIError) {
    return `Fehler von der API (${fehler.status}): ${fehler.message}`;
  }
  if (fehler instanceof Anthropic.APIConnectionError) {
    return "Keine Verbindung zu Anthropic. Bitte gleich noch einmal versuchen.";
  }
  return "Unerwarteter Fehler auf dem Server.";
}
