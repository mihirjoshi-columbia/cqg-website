-- CTT Live: an optional host console per game, a self-contained HTML page the organizers run on the
-- presenter laptop (round clock, projector slides, cue list).
--
-- The page describes the game, and this repo is public, so the file is never committed: an admin
-- uploads it from Admin -> CTT Live -> <game> -> Host console, and it lives only in this table.
-- It is served only to admins, by app/portal/admin/ctt-live/[game]/console/route.ts.
--
-- RLS on with no policies, like the other ctt_live_* tables: only server code using the service role
-- (after requireAdmin()) can read or write it.
--
-- Run after 0026_ctt_live.sql.

create table if not exists ctt_live_host_consoles (
  game_id uuid primary key references ctt_live_games(id) on delete cascade,
  html text not null check (length(html) between 1 and 4000000),
  file_name text not null default '',
  updated_at timestamptz not null default now(),
  updated_by uuid references auth.users(id) on delete set null
);

alter table ctt_live_host_consoles enable row level security;
