-- Wann Frag mal benutzt wird (17.12.2026).
--
-- Tobi: „ich will sehen können zu welchen Uhrzeiten Amy die KI app nutzt“.
-- Die Funktion amy-chat schreibt je angemeldeter Anfrage eine Zeile: Zeit,
-- Nutzer-ID und Art – "offen" (die App fragt beim Start und beim Zurückkommen
-- das Guthaben ab) oder "frage" (ein Gespräch geht an Claude). Kein Text, kein
-- Modell, keine Datei. Lesen darf nur der geheime Schlüssel; Tobis Übersicht
-- „Meine Apps“ (Repo Finanzdienste/Apps, tools/apps-uebersicht.sql) liest
-- über ihre passwortgeschützte Funktion.
--
-- Einspielen: Supabase → SQL Editor → am Stück. Wiederholbar.

create table if not exists fragmal_nutzung (
  id bigint generated always as identity primary key,
  zeit timestamptz not null default now(),
  nutzer uuid not null,
  art text not null check (art in ('offen', 'frage'))
);
comment on table fragmal_nutzung is 'Frag mal: wann die App offen war und wann gefragt wurde (Zeit, Nutzer, Art) – kein Inhalt. Schreibt nur amy-chat.';
create index if not exists fragmal_nutzung_zeit on fragmal_nutzung (zeit);
alter table fragmal_nutzung enable row level security;
revoke all on table fragmal_nutzung from anon, authenticated;
