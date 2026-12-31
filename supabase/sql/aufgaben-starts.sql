-- Jede Aufgabe im Bereich Code startet genau einmal (31.12.2026). Eine Aufgabe,
-- die auf Netz gewartet hatte, startete ein zweites Mal, wenn die App genau beim
-- Abschicken zuging. Tobi: „Ja mach“.
--
-- Die App gibt jeder Aufgabe eine zufällige Kennung mit, bei jedem Versuch
-- dieselbe. Die Funktion amy-chat merkt sie hier vor, bevor sie bei Anthropic
-- eine Sitzung anlegt, und trägt danach die Sitzung ein (agenten.ts,
-- aufgabeStarten). Kein Text, kein Titel. Nur der geheime Schlüssel liest und
-- schreibt. Wiederholbar; muss da sein, bevor die Funktion veröffentlicht wird.
-- Eingespielt am 31.12.2026 als Migration fragmal_starts.
create table if not exists public.fragmal_starts (
  nutzer uuid not null,
  kennung text not null,
  versuch timestamptz not null default now(),
  sitzung text,
  primary key (nutzer, kennung)
);
comment on table public.fragmal_starts is 'Frag mal: welche Aufgabe der App schon gestartet ist (Kennung, Sitzung) – kein Inhalt. Schreibt nur amy-chat.';
alter table public.fragmal_starts enable row level security;
revoke all on public.fragmal_starts from anon, authenticated;
grant select, insert, update, delete on public.fragmal_starts to service_role;
