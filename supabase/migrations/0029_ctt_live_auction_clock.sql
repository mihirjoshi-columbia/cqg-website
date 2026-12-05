-- CTT Live: an optional countdown on auctions, run by the database clock.
--
-- An auction with duration_seconds opens with closes_at = now + duration. While it's open, admins (or the
-- host console) can pause it (bids are refused and the time left is kept in paused_remaining_ms), resume,
-- add time, or end it early. Once closes_at has passed, the first request that notices (a competitor's
-- poll, the admin page, or the host console) closes bidding; with auto_publish it also sends each winning
-- team its rank's message from rank_messages. Auctions without a duration work exactly as before.
--
-- Run after 0028_ctt_live_dashboard.sql.

alter table ctt_live_auctions add column if not exists duration_seconds integer check (duration_seconds is null or duration_seconds between 5 and 3600);
alter table ctt_live_auctions add column if not exists closes_at timestamptz;
alter table ctt_live_auctions add column if not exists paused_remaining_ms integer;
alter table ctt_live_auctions add column if not exists auto_publish boolean not null default false;

-- The "default auctions" an uploaded host console offers (read from the page when it's uploaded, so the
-- game's auction text stays out of this public repo). {name, auctions: [...]} or null.
alter table ctt_live_host_consoles add column if not exists auction_preset jsonb;

-- Bids that left a phone as the countdown hit zero still count.
create or replace function ctt_live_bid_grace() returns interval language sql immutable as $$ select interval '1 second' $$;

-- Same as 0026, plus: no bids while paused or after the countdown ends. Raises one of: not_found,
-- closed, paused, out_of_range, already_bid.
create or replace function ctt_live_submit_bid(p_auction_id uuid, p_user_id uuid, p_amount integer)
returns ctt_live_bids
language plpgsql
security definer
set search_path = public
as $$
declare
  v_auction ctt_live_auctions%rowtype;
  v_team_id uuid;
  v_bid ctt_live_bids%rowtype;
begin
  select * into v_auction from ctt_live_auctions where id = p_auction_id for share;
  if not found then
    raise exception 'not_found';
  end if;

  select m.team_id into v_team_id
  from ctt_live_team_members m
  join ctt_live_teams t on t.id = m.team_id
  join ctt_live_runs r on r.id = t.run_id
  where m.user_id = p_user_id
    and t.run_id = v_auction.run_id
    and t.activated_at is not null
    and r.status = 'current';
  if v_team_id is null then
    raise exception 'not_found';
  end if;

  if v_auction.status <> 'open' then
    raise exception 'closed';
  end if;
  if v_auction.paused_remaining_ms is not null then
    raise exception 'paused';
  end if;
  if v_auction.closes_at is not null and clock_timestamp() > v_auction.closes_at + ctt_live_bid_grace() then
    raise exception 'closed';
  end if;

  if p_amount is null or p_amount < v_auction.min_bid or p_amount > v_auction.max_bid then
    raise exception 'out_of_range';
  end if;

  begin
    insert into ctt_live_bids (auction_id, team_id, amount, submitted_by)
    values (p_auction_id, v_team_id, p_amount, p_user_id)
    returning * into v_bid;
  exception when unique_violation then
    raise exception 'already_bid';
  end;

  return v_bid;
end;
$$;

-- Closes an open auction (now if p_force, otherwise only once its countdown has run out) and, with
-- auto_publish, sends the results using rank_messages. Safe to call from many requests at once: the
-- row lock makes the first caller do the work and the rest see it done. Returns the auction's status
-- afterwards, or 'needs_messages' when it closed but a winning rank has no message (send by hand then).
create or replace function ctt_live_auction_finish(p_auction_id uuid, p_force boolean default false)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_auction ctt_live_auctions%rowtype;
  v_messages jsonb;
begin
  select * into v_auction from ctt_live_auctions where id = p_auction_id for update;
  if not found then
    raise exception 'not_found';
  end if;
  if v_auction.status <> 'open' then
    return v_auction.status;
  end if;
  if not p_force and (v_auction.closes_at is null or v_auction.paused_remaining_ms is not null
                      or clock_timestamp() <= v_auction.closes_at + ctt_live_bid_grace()) then
    return 'open';
  end if;

  update ctt_live_auctions
  set status = 'closed', closed_at = clock_timestamp(), paused_remaining_ms = null
  where id = p_auction_id;
  if not v_auction.auto_publish then
    return 'closed';
  end if;

  select coalesce(jsonb_object_agg(team_id::text, coalesce(v_auction.rank_messages[rn], '')), '{}'::jsonb)
  into v_messages
  from (
    select team_id, row_number() over (order by amount desc, submitted_at asc, id asc)::int as rn
    from ctt_live_bids
    where auction_id = p_auction_id
  ) ranked
  where rn <= v_auction.winners;

  begin
    perform ctt_live_publish_results(p_auction_id, v_messages);
  exception when others then
    -- Leaves the auction closed with no results sent; an admin sends them from the Auctions tab.
    return 'needs_messages';
  end;
  return 'published';
end;
$$;

-- Starts, pauses, resumes, extends or ends an auction's countdown. p_action is one of:
--   start   a draft opens now; its countdown is p_seconds (or duration_seconds) long
--   pause   bidding stops and the time left is kept
--   resume  bidding reopens with the time that was left
--   extend  adds p_seconds (to the time left, if paused)
--   finish  ends bidding now (and sends results if auto_publish)
-- Raises one of: not_found, another_open, not_draft, not_open, no_timer, bad_seconds.
-- Returns {status, closesAt, pausedMs, serverNow} (times in epoch ms).
create or replace function ctt_live_auction_clock(p_auction_id uuid, p_action text, p_seconds integer default null)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_auction ctt_live_auctions%rowtype;
  v_now timestamptz := clock_timestamp();
  v_seconds integer;
  v_status text;
begin
  select * into v_auction from ctt_live_auctions where id = p_auction_id for update;
  if not found then
    raise exception 'not_found';
  end if;

  if p_action = 'start' then
    if v_auction.status <> 'draft' then
      raise exception 'not_draft';
    end if;
    v_seconds := coalesce(p_seconds, v_auction.duration_seconds);
    if v_seconds is null or v_seconds < 5 or v_seconds > 3600 then
      raise exception 'bad_seconds';
    end if;
    begin
      update ctt_live_auctions
      set status = 'open', opened_at = v_now, duration_seconds = v_seconds,
          closes_at = v_now + make_interval(secs => v_seconds), paused_remaining_ms = null
      where id = p_auction_id;
    exception when unique_violation then
      raise exception 'another_open';
    end;
  elsif p_action = 'finish' then
    if v_auction.status <> 'open' then
      raise exception 'not_open';
    end if;
    v_status := ctt_live_auction_finish(p_auction_id, true);
  else
    if v_auction.status <> 'open' then
      raise exception 'not_open';
    end if;
    if v_auction.closes_at is null then
      raise exception 'no_timer';
    end if;
    if p_action = 'pause' then
      if v_auction.paused_remaining_ms is null then
        update ctt_live_auctions
        set paused_remaining_ms = greatest(0, (extract(epoch from (v_auction.closes_at - v_now)) * 1000)::integer)
        where id = p_auction_id;
      end if;
    elsif p_action = 'resume' then
      if v_auction.paused_remaining_ms is not null then
        update ctt_live_auctions
        set closes_at = v_now + make_interval(secs => greatest(v_auction.paused_remaining_ms, 5000) / 1000.0),
            paused_remaining_ms = null
        where id = p_auction_id;
      end if;
    elsif p_action = 'extend' then
      if p_seconds is null or p_seconds < 1 or p_seconds > 600 then
        raise exception 'bad_seconds';
      end if;
      if v_auction.paused_remaining_ms is not null then
        update ctt_live_auctions set paused_remaining_ms = v_auction.paused_remaining_ms + p_seconds * 1000 where id = p_auction_id;
      else
        -- Extending after the countdown ran out (but before anyone closed it) restarts from now.
        update ctt_live_auctions
        set closes_at = greatest(v_auction.closes_at, v_now) + make_interval(secs => p_seconds)
        where id = p_auction_id;
      end if;
    else
      raise exception 'bad_action';
    end if;
  end if;

  select * into v_auction from ctt_live_auctions where id = p_auction_id;
  return jsonb_build_object(
    'status', coalesce(v_status, v_auction.status),
    'closesAt', ctt_live_ms(v_auction.closes_at),
    'pausedMs', v_auction.paused_remaining_ms,
    'serverNow', ctt_live_ms(clock_timestamp())
  );
end;
$$;

-- Closes (and, with auto_publish, sends) any auction of this run whose countdown has run out.
-- Cheap when there's nothing to do: one indexed lookup.
create or replace function ctt_live_finish_due(p_run_id uuid)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
  v_n integer := 0;
begin
  for v_id in
    select id from ctt_live_auctions
    where run_id = p_run_id and status = 'open' and paused_remaining_ms is null
      and closes_at is not null and closes_at + ctt_live_bid_grace() < clock_timestamp()
  loop
    perform ctt_live_auction_finish(v_id, false);
    v_n := v_n + 1;
  end loop;
  return v_n;
end;
$$;

-- 0028's view, plus: closes an auction whose countdown ran out before answering, and adds the
-- countdown (closesAt, pausedMs, durationSeconds) to the current auction.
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
  v_auction ctt_live_auctions%rowtype;
begin
  v_view := ctt_live_competitor_view(p_user_id, p_slug);
  if coalesce((v_view->>'visible')::boolean, false) is not true then
    return v_view;
  end if;

  v_team_id := (v_view->'team'->>'id')::uuid;
  select run_id into v_run_id from ctt_live_teams where id = v_team_id;

  if v_view->'current'->>'status' = 'open' and ctt_live_finish_due(v_run_id) > 0 then
    v_view := ctt_live_competitor_view(p_user_id, p_slug);
  end if;

  if v_view->'current' is not null and jsonb_typeof(v_view->'current') = 'object' then
    select * into v_auction from ctt_live_auctions where id = (v_view->'current'->>'id')::uuid;
    if found then
      v_view := jsonb_set(v_view, '{current}', (v_view->'current') || jsonb_build_object(
        'closesAt', ctt_live_ms(v_auction.closes_at),
        'pausedMs', v_auction.paused_remaining_ms,
        'durationSeconds', v_auction.duration_seconds
      ));
    end if;
  end if;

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

revoke all on function ctt_live_bid_grace() from public, anon, authenticated;
revoke all on function ctt_live_submit_bid(uuid, uuid, integer) from public, anon, authenticated;
revoke all on function ctt_live_auction_finish(uuid, boolean) from public, anon, authenticated;
revoke all on function ctt_live_auction_clock(uuid, text, integer) from public, anon, authenticated;
revoke all on function ctt_live_finish_due(uuid) from public, anon, authenticated;
revoke all on function ctt_live_competitor_view_v2(uuid, text, bigint) from public, anon, authenticated;
grant execute on function ctt_live_bid_grace() to service_role;
grant execute on function ctt_live_submit_bid(uuid, uuid, integer) to service_role;
grant execute on function ctt_live_auction_finish(uuid, boolean) to service_role;
grant execute on function ctt_live_auction_clock(uuid, text, integer) to service_role;
grant execute on function ctt_live_finish_due(uuid) to service_role;
grant execute on function ctt_live_competitor_view_v2(uuid, text, bigint) to service_role;
