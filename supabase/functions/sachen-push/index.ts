/*
 * Einstieg der Supabase-Funktion „sachen-push“ (siehe handler.ts und
 * lauf.js). Keine eigenen Secrets: SUPABASE_URL und den Betreiber-Schlüssel
 * setzt Supabase selbst, das VAPID-Paar liegt in der Datenbank.
 */

import { erstelleHandler, secretKey } from "./handler.ts";

Deno.serve(erstelleHandler({ url: Deno.env.get("SUPABASE_URL") || "", schluessel: secretKey() }));
