/*
 * Startet die Funktion sachen-push lokal für die Tests (tests/sachen-push.test.mjs).
 * SUPABASE_URL ist der Nachbau aus dem Test: /rest/v1/… die Datenbank, und
 * was an einen Push-Dienst ginge (https://<dienst>/<pfad>), geht an
 * <nachbau>/netz/<dienst>/<pfad> – geprüft wird trotzdem die echte Adresse.
 */

import { erstelleHandler, secretKey } from "../supabase/functions/sachen-push/handler.ts";

const nachbau = Deno.env.get("SUPABASE_URL") ?? "";

Deno.serve(
  {
    port: Number(Deno.env.get("PORT") ?? 0),
    hostname: "127.0.0.1",
    onListen: ({ port }) => console.log(`bereit ${port}`),
  },
  erstelleHandler({
    url: nachbau,
    schluessel: secretKey(),
    holen: (adresse, init) => {
      const u = new URL(String(adresse));
      return fetch(u.origin === nachbau ? u : `${nachbau}/netz/${u.host}${u.pathname}${u.search}`, init);
    },
  }),
);
