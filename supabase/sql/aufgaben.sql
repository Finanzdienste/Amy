-- Agenten in „Frag mal“ (Bereich Code): welche Aufgabe (Managed-Agents-Sitzung)
-- wem gehört, und welche geplanten Aufgaben es gibt. Keine Inhalte: Texte und
-- Ergebnisse liegen bei Anthropic und kommen nur über die Funktion.
-- Eingespielt am 27.12.2026 als Migration fragmal_aufgaben.
create table if not exists public.fragmal_aufgaben (
  sitzung text primary key,
  nutzer uuid not null,
  titel text not null default '',
  modell text,
  erstellt timestamptz not null default now(),
  status text not null default 'laeuft',
  kosten_usd numeric not null default 0,
  archiviert boolean not null default false,
  plan text
);
create index if not exists fragmal_aufgaben_nutzer on public.fragmal_aufgaben (nutzer, erstellt desc);
alter table public.fragmal_aufgaben enable row level security;

create table if not exists public.fragmal_plaene (
  id text primary key,
  nutzer uuid not null,
  name text not null default '',
  erstellt timestamptz not null default now()
);
create index if not exists fragmal_plaene_nutzer on public.fragmal_plaene (nutzer);
alter table public.fragmal_plaene enable row level security;

-- IDs von Umgebung und Agent bei Anthropic (einmal angelegt, dann wiederverwendet)
create table if not exists public.fragmal_einstellung (
  schluessel text primary key,
  wert text not null
);
alter table public.fragmal_einstellung enable row level security;

revoke all on public.fragmal_aufgaben, public.fragmal_plaene, public.fragmal_einstellung from anon, authenticated;
grant select, insert, update, delete on public.fragmal_aufgaben, public.fragmal_plaene, public.fragmal_einstellung to service_role;
