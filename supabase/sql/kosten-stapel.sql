-- Antworten im Hintergrund (Message Batches): die Nummer des Auftrags, damit
-- seine Kosten nur einmal zählen, auch wenn die App mehrmals nachfragt.
-- Eingespielt am 20.12.2026.
alter table public.fragmal_kosten add column if not exists stapel text;
create unique index if not exists fragmal_kosten_stapel_eindeutig on public.fragmal_kosten (stapel);
