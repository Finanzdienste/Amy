-- Was bei einer Frage technisch passiert (Tobi, 21.12.2026: „detaillierter
-- loggen wie genau es bei Amy läuft“). Nur Ablauf und Fehler, nie Inhalte:
-- Zeit, Nutzer, ein Kennzeichen je Anfrage, App-Fassung, Modell, Aufwand,
-- Ereignis, Millisekunden seit Beginn und ein kurzer technischer Text.
-- Nur die Funktion amy-chat schreibt und liest (geheimer Schlüssel).
-- Eingespielt am 21.12.2026.
create table if not exists public.fragmal_protokoll (
  id bigint generated always as identity primary key,
  zeit timestamptz not null default now(),
  nutzer uuid,
  lauf text,
  fassung text,
  modell text,
  aufwand text,
  ereignis text not null,
  ms integer,
  detail text
);
create index if not exists fragmal_protokoll_zeit on public.fragmal_protokoll (zeit);
alter table public.fragmal_protokoll enable row level security;
revoke all on public.fragmal_protokoll from anon, authenticated;
grant select, insert, delete on public.fragmal_protokoll to service_role;
