-- CTT Live: a live dashboard on each competitor's game page, listing what their team currently knows.
--
-- The host console (see 0027) publishes the public part as one JSON document per run: the round clock,
-- sections of rows (each a label and its current value), and the updates released so far. It's built
-- from public cues only. A team that wins an auction sees its award next to the row the auction is
-- linked to (ctt_live_auctions.board_key).
--
-- Board shape (written by server code after requireAdmin(); rendered as plain text, never HTML):
--   { clock: {state, elapsed, duration, at}, sections: [{title, rows: [{key, label, value, detail?, auction?}]}],
--     feed: [{minute, title, detail?}] }
--
-- RLS on with no policies, like the other ctt_live_* tables.
--
-- Run after 0027_ctt_live_host_console.sql.

create table if not exists ctt_live_boards (
  run_id uuid primary key references ctt_live_runs(id) on delete cascade,
  board jsonb not null,
  updated_at timestamptz not null default clock_timestamp(),
  updated_by uuid references auth.users(id) on delete set null
);

alter table ctt_live_boards enable row level security;

-- Which dashboard row an auction's information belongs to (a key the host console defines).
alter table ctt_live_auctions add column if not exists board_key text;

-- The competitor view plus the dashboard. p_board_since is the version (updated_at in ms) the caller
-- already has: the board itself is only sent when it's newer, since ~160 phones poll every 2 seconds.
create or replace function ctt_live_competitor_view_v2(p_user_id uuid, p_slug text, p_board_since bigint default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_view jsonb;
  v_run_id uuid;
  v_team_id uuid;
  v_board ctt_live_boards%rowtype;
  v_version bigint;
  v_private jsonb;
begin
  v_view := ctt_live_competitor_view(p_user_id, p_slug);
  if coalesce((v_view->>'visible')::boolean, false) is not true then
    return v_view;
  end if;

  v_team_id := (v_view->'team'->>'id')::uuid;
  select run_id into v_run_id from ctt_live_teams where id = v_team_id;

  select * into v_board from ctt_live_boards where run_id = v_run_id;
  if found then
    v_version := ctt_live_ms(v_board.updated_at);
    v_view := v_view || jsonb_build_object('boardVersion', v_version);
    if p_board_since is null or v_version > p_board_since then
      v_view := v_view || jsonb_build_object('board', v_board.board);
    end if;
  else
    v_view := v_view || jsonb_build_object('boardVersion', 0);
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'boardKey', x.board_key,
    'title', x.title,
    'rank', w.rank,
    'message', w.message
  ) order by x.published_at), '[]'::jsonb)
  into v_private
  from ctt_live_awards w
  join ctt_live_auctions x on x.id = w.auction_id
  where w.team_id = v_team_id and x.run_id = v_run_id and x.status = 'published';

  return v_view || jsonb_build_object('privateInfo', v_private);
end;
$$;

revoke all on function ctt_live_competitor_view_v2(uuid, text, bigint) from public, anon, authenticated;
grant execute on function ctt_live_competitor_view_v2(uuid, text, bigint) to service_role;
