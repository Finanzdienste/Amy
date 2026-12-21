/*
 * Die Edge Function sachen-push (siehe lauf.js, Einstieg index.ts):
 * Mitteilungen in der Sachen-App von Boxenstopp.
 *
 *   GET    der öffentliche VAPID-Schlüssel für die App (Boxenstopp
 *          sachen/push.js): { "oeffentlich": "…" }
 *   POST   {}                         ein Durchlauf – die Datenbank stößt ihn
 *                                     an (supabase/sql/sachen-push.sql)
 *          { art: "probe", kennung }  eine Probe-Mitteilung jetzt gleich
 *
 * Ohne Ausweis aufrufbar (verify_jwt aus, supabase/config.toml): Ein
 * Durchlauf schickt nur, was ohnehin wartet (Nachrichten schreibt nur der
 * Betreiber), und eine Probe geht nur an das Gerät, dessen Kennung man kennt
 * (zufällig, nur auf dem Gerät), höchstens fünfmal am Tag.
 * SUPABASE_URL und den Betreiber-Schlüssel setzt Supabase selbst.
 */
import { lauf, probe, vapidHolen } from "./lauf.js";

const KOPF = { "Access-Control-Allow-Origin": "*", "Access-Control-Allow-Methods": "GET, POST, OPTIONS", "Access-Control-Allow-Headers": "content-type" };
const antwort = (body: unknown, status = 200) => Response.json(body, { status, headers: KOPF });

export function secretKey(): string {
  const neu = Deno.env.get("SUPABASE_SECRET_KEYS");
  if (neu) {
    try {
      const schluessel = JSON.parse(neu);
      if (schluessel.default) return schluessel.default;
    } catch {
      // weiter mit dem alten Schlüssel
    }
  }
  return Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
}

export function erstelleHandler({ url, schluessel, holen = fetch }: { url: string; schluessel: string; holen?: typeof fetch }) {
  return async (req: Request): Promise<Response> => {
    if (req.method === "OPTIONS") return new Response(null, { status: 204, headers: KOPF });
    if (!url || !schluessel) return antwort({ fehler: "SUPABASE_URL oder der Betreiber-Schlüssel fehlt" }, 500);
    try {
      if (req.method === "GET") {
        const { oeffentlich } = await vapidHolen({ url, schluessel, holen });
        return antwort({ oeffentlich });
      }
      if (req.method !== "POST") return antwort({ fehler: "nur GET und POST" }, 405);
      let rumpf: Record<string, unknown> = {};
      try { rumpf = await req.json(); } catch { /* leer: ein Durchlauf */ }
      if (rumpf && rumpf.art === "probe") {
        const r = await probe({ url, schluessel, kennung: String(rumpf.kennung ?? ""), holen });
        console.log("sachen-push Probe:", JSON.stringify({ ok: r.ok, grund: r.grund, status: r.status, dienst: r.dienst }));
        return antwort(r, r.ok ? 200 : r.grund === "grenze" ? 429 : r.grund === "fehlt" || r.grund === "abo" ? 404 : r.grund === "kennung" ? 400 : 502);
      }
      const ergebnis = await lauf({ url, schluessel, holen });
      if (ergebnis.nachrichten) console.log("sachen-push:", JSON.stringify(ergebnis));
      return antwort(ergebnis);
    } catch (e) {
      console.error("sachen-push:", e);
      return antwort({ fehler: String(e && (e as Error).message ? (e as Error).message : e) }, 500);
    }
  };
}
