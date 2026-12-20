-- Mitteilungen in der Sachen-App von Boxenstopp (20.12.2026, Sachen v26).
--
-- Tobi: „Ja, bau Push für ihre Sachen-App ein“ – Marielles Liste hatte keine
-- Push-Nachrichten (Boxenstopps eigene laufen über GitHub Actions im
-- Daten-Repo, an das ein Gast nicht herankommt).
--
-- sachen_push:      je Gerät das Abo beim Push-Dienst, für wen (der Name aus
--                   dem Zugang, klein: „marielle“) und die Farbe der App.
--                   Die App schreibt über sachen_push_melden; lesen kann nur
--                   der Betreiber (Edge Function sachen-push).
-- sachen_nachricht: was jemand bekommen soll. Schreiben kann nur der
--                   Betreiber (Tobi über Claude, SQL). Sie wartet bis „bis“
--                   (14 Tage) – auch auf ein Gerät, das sich erst später
--                   anmeldet. erreicht: die Geräte, die sie schon haben.
--
-- Eine neue Nachricht und ein neues Gerät, für das etwas wartet, stoßen die
-- Funktion gleich an (pg_net), stündlich noch einmal, falls ein Anstoß
-- verloren ging.
--
-- Eine Nachricht schicken (SQL Editor):
--   insert into sachen_nachricht (an, titel, text) values ('marielle', 'Neu in Sachen', '…');
-- Nachsehen, ob sie angekommen ist (Zahlen, keine Adressen):
--   select id, an, angelegt, cardinality(erreicht) as geraete,
--          (select count(*) from sachen_push p where p.wer = n.an) as angemeldet
--   from sachen_nachricht n order by id desc limit 5;
--
-- Einspielen: Supabase → SQL Editor → am Stück. Wiederholbar.

create table if not exists sachen_push (
  kennung text primary key check (kennung ~ '^[a-z0-9]{20,40}$'),
  wer text not null check (wer ~ '^[a-zäöüß]{2,20}$'),
  abo jsonb not null,
  geraet text not null default '' check (geraet in ('', 'Android', 'iPhone', 'iPad', 'Browser')),
  farbe text not null default '' check (farbe in ('', 'lila')),
  proben integer not null default 0,
  probe_tag text,
  angelegt timestamptz not null default now(),
  at timestamptz not null default now()
);
alter table sachen_push enable row level security;
comment on table sachen_push is 'Sachen-App (Boxenstopp): je Gerät das Push-Abo. Nur die Edge Function sachen-push liest (Betreiber-Schlüssel); die App schreibt über sachen_push_melden.';

create table if not exists sachen_nachricht (
  id bigint generated always as identity primary key,
  an text not null check (an ~ '^[a-zäöüß]{2,20}$'),
  titel text not null default 'Sachen' check (length(titel) between 1 and 60),
  text text not null check (length(text) between 1 and 300),
  angelegt timestamptz not null default now(),
  bis timestamptz not null default now() + interval '14 days',
  erreicht text[] not null default '{}'
);
alter table sachen_nachricht enable row level security;
comment on table sachen_nachricht is 'Sachen-App (Boxenstopp): Mitteilungen an eine Person. Nur der Betreiber schreibt; die Edge Function sachen-push schickt sie an jedes ihrer Geräte (erreicht).';

-- Die Funktion anstoßen (pg_net schickt nach dem Commit).
create or replace function sachen_push_anstossen()
returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform net.http_post(
    url := 'https://vjyohppohmvhhxgwouti.supabase.co/functions/v1/sachen-push',
    body := '{}'::jsonb,
    headers := '{"Content-Type": "application/json"}'::jsonb,
    timeout_milliseconds := 8000);
end $$;
revoke all on function sachen_push_anstossen() from public, anon, authenticated;

-- An: Abo ablegen oder auffrischen. Aus: die Zeile ist weg. Zurück kommt {"an": true|false}.
create or replace function sachen_push_melden(p_kennung text, p_an boolean, p_wer text default '', p_abo jsonb default null, p_geraet text default '', p_farbe text default '')
returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare
  v_wer text := lower(btrim(coalesce(p_wer, '')));
begin
  if p_kennung is null or p_kennung !~ '^[a-z0-9]{20,40}$' then raise exception 'kennung'; end if;
  if not coalesce(p_an, false) then
    delete from sachen_push where kennung = p_kennung;
    return jsonb_build_object('an', false);
  end if;
  if v_wer !~ '^[a-zäöüß]{2,20}$' then raise exception 'wer'; end if;
  if p_abo is null or jsonb_typeof(p_abo) <> 'object' or coalesce(p_abo->>'endpoint', '') !~ '^https://[^ ]{10,}$' or length(p_abo->>'endpoint') > 1000
     or coalesce(p_abo->'keys'->>'p256dh', '') !~ '^[A-Za-z0-9_-]{80,100}$' or coalesce(p_abo->'keys'->>'auth', '') !~ '^[A-Za-z0-9_-]{16,32}$' then
    raise exception 'abo';
  end if;
  if not exists (select 1 from sachen_push where kennung = p_kennung)
     and (select count(*) from sachen_push) >= 100 then
    raise exception 'voll';
  end if;
  insert into sachen_push (kennung, wer, abo, geraet, farbe)
  values (p_kennung, v_wer,
          jsonb_build_object('endpoint', p_abo->>'endpoint', 'keys', jsonb_build_object('p256dh', p_abo->'keys'->>'p256dh', 'auth', p_abo->'keys'->>'auth')),
          case when p_geraet in ('Android', 'iPhone', 'iPad', 'Browser') then p_geraet else '' end,
          case when p_farbe = 'lila' then 'lila' else '' end)
  on conflict (kennung) do update set wer = excluded.wer, abo = excluded.abo, geraet = excluded.geraet, farbe = excluded.farbe, at = now();
  -- Wartet für sie etwas, das dieses Gerät noch nicht hat: gleich los
  if exists (select 1 from sachen_nachricht where an = v_wer and bis > now() and not (p_kennung = any(erreicht))) then
    perform sachen_push_anstossen();
  end if;
  return jsonb_build_object('an', true);
end $$;
revoke all on function sachen_push_melden(text, boolean, text, jsonb, text, text) from public;
grant execute on function sachen_push_melden(text, boolean, text, jsonb, text, text) to anon, authenticated;

-- Eine Nachricht für ein Gerät nehmen: nur der erste Lauf bekommt true (nie doppelt).
create or replace function sachen_push_nehmen(p_id bigint, p_kennung text)
returns boolean
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  update sachen_nachricht set erreicht = array_append(erreicht, p_kennung)
   where id = p_id and bis > now() and not (p_kennung = any(erreicht));
  return found;
end $$;
revoke all on function sachen_push_nehmen(bigint, text) from public, anon, authenticated;

-- Kam sie nicht an (kein Netz, Fehler beim Dienst): zurückgeben, der nächste Lauf versucht es noch einmal.
create or replace function sachen_push_zurueck(p_id bigint, p_kennung text)
returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  update sachen_nachricht set erreicht = array_remove(erreicht, p_kennung) where id = p_id;
end $$;
revoke all on function sachen_push_zurueck(bigint, text) from public, anon, authenticated;

-- Eine neue Nachricht: gleich los.
create or replace function sachen_nachricht_neu()
returns trigger
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  perform sachen_push_anstossen();
  return null;
end $$;
revoke all on function sachen_nachricht_neu() from public, anon, authenticated;
drop trigger if exists sachen_nachricht_neu on sachen_nachricht;
create trigger sachen_nachricht_neu after insert on sachen_nachricht for each statement execute function sachen_nachricht_neu();

-- Stündlich: Wartet etwas auf ein angemeldetes Gerät, noch einmal anstoßen; Abgelaufenes nach 30 Tagen weg.
create or replace function sachen_push_nachsehen()
returns void
language plpgsql security definer set search_path = public, pg_temp as $$
begin
  delete from sachen_nachricht where bis < now() - interval '30 days';
  if exists (select 1 from sachen_nachricht n join sachen_push p on p.wer = n.an
              where n.bis > now() and not (p.kennung = any(n.erreicht))) then
    perform sachen_push_anstossen();
  end if;
end $$;
revoke all on function sachen_push_nachsehen() from public, anon, authenticated;

do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule(jobid) from cron.job where jobname = 'sachen-push';
    perform cron.schedule('sachen-push', '17 * * * *', 'select public.sachen_push_nachsehen()');
  end if;
end $$;
