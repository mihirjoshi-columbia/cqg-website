-- CTT Live: games played during the tournament, with sealed-bid auctions for private information.
--
-- Everything belongs to a run of a game. A run is a test (any account can be on a team) or the
-- competition (only accepted CTT competitors), and each game has at most one current run. Archiving
-- a run keeps all of its data read-only and hides it from its teams.
--
-- Teams are hidden from their own members until an admin activates them, and nobody who isn't on an
-- activated team in a current run may learn anything about the game. So there are NO row-level
-- security policies on these tables: the browser can't read or write them at all. Every read and
-- write goes through server code that first checks who is asking (admins via requireAdmin(),
-- competitors via their session), then uses the service role. The functions below hold the rules
-- that must hold under concurrency (one bid per team, no bid after close, one open auction) and are
-- callable by the service role only.
--
-- Run after 0025_event_capacity_skips_test_account.sql.

create table if not exists ctt_live_games (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique check (slug ~ '^[a-z0-9-]+$'),
  name text not null,
  blurb text not null default '',
  sort_order integer not null default 0,
  created_at timestamptz not null default now()
);

-- No game is created here: this repo is public, and game names stay secret until the tournament.
-- Admins add games from Admin -> CTT Live, so their names only ever live in the database.

create table if not exists ctt_live_runs (
  id uuid primary key default gen_random_uuid(),
  game_id uuid not null references ctt_live_games(id) on delete cascade,
  name text not null check (length(trim(name)) > 0),
  kind text not null check (kind in ('test', 'competition')),
  status text not null default 'current' check (status in ('current', 'archived')),
  created_at timestamptz not null default now(),
  created_by uuid references auth.users(id) on delete set null,
  archived_at timestamptz,
  archived_by uuid references auth.users(id) on delete set null
);

-- At most one current run per game.
create unique index if not exists ctt_live_runs_one_current on ctt_live_runs (game_id) where status = 'current';

create table if not exists ctt_live_teams (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null references ctt_live_runs(id) on delete cascade,
  number integer not null check (number > 0),
  name text not null check (length(trim(name)) > 0),
  -- null = hidden from its members.
  activated_at timestamptz,
  created_at timestamptz not null default now(),
  unique (run_id, number)
);

create unique index if not exists ctt_live_teams_name on ctt_live_teams (run_id, lower(name));

-- user_id is the person's website account: a CQG profile or a CTT profile (both share auth ids).
create table if not exists ctt_live_team_members (
  team_id uuid not null references ctt_live_teams(id) on delete cascade,
  run_id uuid not null references ctt_live_runs(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  added_at timestamptz not null default now(),
  added_by uuid references auth.users(id) on delete set null,
  primary key (team_id, user_id),
  -- One team per person per run.
  unique (run_id, user_id)
);

create index if not exists ctt_live_team_members_user on ctt_live_team_members (user_id);

create table if not exists ctt_live_auctions (
  id uuid primary key default gen_random_uuid(),
  run_id uuid not null references ctt_live_runs(id) on delete cascade,
  title text not null check (length(trim(title)) > 0),
  description text not null default '',
  winners integer not null default 5 check (winners between 1 and 20),
  min_bid integer not null default 1 check (min_bid >= 0),
  max_bid integer not null default 30,
  -- Drafted ahead, one per rank 1..winners. Copied into ctt_live_awards when results are sent.
  rank_messages text[] not null default '{}',
  status text not null default 'draft' check (status in ('draft', 'open', 'closed', 'published')),
  created_at timestamptz not null default now(),
  opened_at timestamptz,
  closed_at timestamptz,
  published_at timestamptz,
  check (max_bid >= min_bid)
);

create index if not exists ctt_live_auctions_run on ctt_live_auctions (run_id);
-- At most one open auction per run.
create unique index if not exists ctt_live_auctions_one_open on ctt_live_auctions (run_id) where status = 'open';

create table if not exists ctt_live_bids (
  id bigint generated always as identity primary key,
  auction_id uuid not null references ctt_live_auctions(id) on delete cascade,
  team_id uuid not null references ctt_live_teams(id) on delete restrict,
  amount integer not null,
  -- null for bids filled in by an admin's "random bids" helper in a test run.
  submitted_by uuid references auth.users(id) on delete set null,
  submitted_at timestamptz not null default clock_timestamp(),
  simulated boolean not null default false,
  -- One final bid per team per auction.
  unique (auction_id, team_id)
);

create table if not exists ctt_live_awards (
  auction_id uuid not null references ctt_live_auctions(id) on delete cascade,
  team_id uuid not null references ctt_live_teams(id) on delete restrict,
  rank integer not null check (rank > 0),
  amount integer not null,
  message text not null,
  published_at timestamptz not null default now(),
  edited_at timestamptz,
  -- When a member of the team first loaded the result (a delivery receipt for admins).
  first_seen_at timestamptz,
  primary key (auction_id, team_id),
  unique (auction_id, rank)
);

alter table ctt_live_games enable row level security;
alter table ctt_live_runs enable row level security;
alter table ctt_live_teams enable row level security;
alter table ctt_live_team_members enable row level security;
alter table ctt_live_auctions enable row level security;
alter table ctt_live_bids enable row level security;
alter table ctt_live_awards enable row level security;

-- Whether this account has an accepted spot in the most recent CTT cycle. Only those people can be
-- put on a team in a competition run.
create or replace function ctt_live_is_accepted_competitor(p_user_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from ctt_applications a
    where (a.cqg_profile_id = p_user_id or a.ctt_profile_id = p_user_id)
      and a.status::text in ('accepted', 'approved')
      and a.cycle_id = (select c.id from ctt_cycles c order by c.opens_at desc limit 1)
  );
$$;

-- Puts people on a team in the team's (current) run, moving them off any other team of that run.
-- Raises on the first person who can't join; nothing is changed in that case. Returns how many
-- people were added or moved.
create or replace function ctt_live_add_members(p_team_id uuid, p_user_ids uuid[], p_added_by uuid)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_team ctt_live_teams%rowtype;
  v_run ctt_live_runs%rowtype;
  v_user uuid;
  v_count integer := 0;
begin
  select * into v_team from ctt_live_teams where id = p_team_id;
  if not found then
    raise exception 'team_not_found';
  end if;

  select * into v_run from ctt_live_runs where id = v_team.run_id for update;
  if v_run.status <> 'current' then
    raise exception 'run_archived';
  end if;

  foreach v_user in array coalesce(p_user_ids, '{}') loop
    if not exists (select 1 from cqg_profiles where id = v_user)
       and not exists (select 1 from ctt_profiles where id = v_user) then
      raise exception 'no_account:%', v_user;
    end if;
    if v_run.kind = 'competition' and not ctt_live_is_accepted_competitor(v_user) then
      raise exception 'not_eligible:%', v_user;
    end if;
    if exists (select 1 from ctt_live_team_members where team_id = p_team_id and user_id = v_user) then
      continue;
    end if;
    delete from ctt_live_team_members where run_id = v_run.id and user_id = v_user;
    insert into ctt_live_team_members (team_id, run_id, user_id, added_by)
    values (p_team_id, v_run.id, v_user, p_added_by);
    v_count := v_count + 1;
  end loop;

  return v_count;
end;
$$;

-- A competitor's bid. The auction row is locked (shared) so that closing, which takes an exclusive
-- lock, waits for bids in flight and every later bid sees it closed. The unique (auction, team)
-- constraint makes the first bid from a team final, however close together teammates click.
-- Raises one of: not_found, closed, out_of_range, already_bid.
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

  -- The bidder's team must be activated, in this auction's run, and the run must be current.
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

-- Closes bidding. Waits for bids in flight (see ctt_live_submit_bid); none can land afterwards.
create or replace function ctt_live_close_auction(p_auction_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_auction ctt_live_auctions%rowtype;
begin
  select * into v_auction from ctt_live_auctions where id = p_auction_id for update;
  if not found then
    raise exception 'not_found';
  end if;
  if v_auction.status <> 'open' then
    raise exception 'not_open';
  end if;
  update ctt_live_auctions set status = 'closed', closed_at = clock_timestamp() where id = p_auction_id;
end;
$$;

-- Sends results: the top `winners` bids (highest amount, then earliest, then lowest id) each get the
-- message in p_messages (a JSON object of team id -> text). Raises missing_message if a winning
-- team has no text, not_closed unless bidding is closed. Returns how many teams got a result.
create or replace function ctt_live_publish_results(p_auction_id uuid, p_messages jsonb)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_auction ctt_live_auctions%rowtype;
  v_bid record;
  v_rank integer := 0;
  v_message text;
begin
  select * into v_auction from ctt_live_auctions where id = p_auction_id for update;
  if not found then
    raise exception 'not_found';
  end if;
  if v_auction.status <> 'closed' then
    raise exception 'not_closed';
  end if;

  delete from ctt_live_awards where auction_id = p_auction_id;

  for v_bid in
    select team_id, amount
    from ctt_live_bids
    where auction_id = p_auction_id
    order by amount desc, submitted_at asc, id asc
    limit v_auction.winners
  loop
    v_rank := v_rank + 1;
    v_message := trim(coalesce(p_messages ->> v_bid.team_id::text, ''));
    if v_message = '' then
      raise exception 'missing_message';
    end if;
    insert into ctt_live_awards (auction_id, team_id, rank, amount, message)
    values (p_auction_id, v_bid.team_id, v_rank, v_bid.amount, v_message);
  end loop;

  update ctt_live_auctions set status = 'published', published_at = now() where id = p_auction_id;
  return v_rank;
end;
$$;

-- ---------- What a competitor's browser may see ----------
-- Both functions below return only the caller's own team's data, and only while that team is
-- activated in a current run. Times are epoch milliseconds. Each poll is one database round trip.

create or replace function ctt_live_ms(p_at timestamptz)
returns bigint
language sql
immutable
as $$ select (extract(epoch from p_at) * 1000)::bigint $$;

create or replace function ctt_live_person_name(p_user_id uuid)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    (select name from cqg_profiles where id = p_user_id),
    (select name from ctt_profiles where id = p_user_id),
    'A teammate'
  );
$$;

-- The CTT Live hub: the games where this person's team is activated in the game's current run.
create or replace function ctt_live_hub(p_user_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(jsonb_agg(row order by sort_order, name), '[]'::jsonb)
  from (
    select
      g.sort_order,
      g.name,
      jsonb_build_object(
        'slug', g.slug,
        'name', g.name,
        'blurb', g.blurb,
        'teamName', t.name,
        'status', coalesce(a.status, 'idle'),
        'title', a.title
      ) as row
    from ctt_live_team_members m
    join ctt_live_teams t on t.id = m.team_id and t.activated_at is not null
    join ctt_live_runs r on r.id = t.run_id and r.status = 'current'
    join ctt_live_games g on g.id = r.game_id
    left join lateral (
      select x.status, x.title
      from ctt_live_auctions x
      where x.run_id = r.id and x.status <> 'draft' and x.opened_at is not null
      order by x.opened_at desc
      limit 1
    ) a on true
    where m.user_id = p_user_id
  ) s;
$$;

-- One game's page for this person: {visible:false} unless their team is activated in the current
-- run. Marks a published result as seen the first time it's loaded.
create or replace function ctt_live_competitor_view(p_user_id uuid, p_slug text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_game ctt_live_games%rowtype;
  v_team ctt_live_teams%rowtype;
  v_run ctt_live_runs%rowtype;
  v_auction ctt_live_auctions%rowtype;
  v_bid ctt_live_bids%rowtype;
  v_award ctt_live_awards%rowtype;
  v_current jsonb := null;
  v_result jsonb := null;
  v_members jsonb;
  v_history jsonb;
begin
  select * into v_game from ctt_live_games where slug = p_slug;
  if not found then
    return jsonb_build_object('visible', false);
  end if;

  select t.* into v_team
  from ctt_live_team_members m
  join ctt_live_teams t on t.id = m.team_id
  join ctt_live_runs r on r.id = t.run_id
  where m.user_id = p_user_id and r.game_id = v_game.id and r.status = 'current' and t.activated_at is not null;
  if not found then
    return jsonb_build_object('visible', false);
  end if;
  select * into v_run from ctt_live_runs where id = v_team.run_id;

  select coalesce(jsonb_agg(jsonb_build_object('id', m.user_id, 'name', ctt_live_person_name(m.user_id)) order by m.added_at, m.user_id), '[]'::jsonb)
  into v_members
  from ctt_live_team_members m
  where m.team_id = v_team.id;

  select * into v_auction
  from ctt_live_auctions
  where run_id = v_run.id and status <> 'draft' and opened_at is not null
  order by opened_at desc
  limit 1;

  if found then
    select * into v_bid from ctt_live_bids where auction_id = v_auction.id and team_id = v_team.id;
    if v_auction.status = 'published' then
      select * into v_award from ctt_live_awards where auction_id = v_auction.id and team_id = v_team.id;
      if found then
        if v_award.first_seen_at is null then
          update ctt_live_awards set first_seen_at = now() where auction_id = v_auction.id and team_id = v_team.id;
        end if;
        v_result := jsonb_build_object(
          'won', true, 'rank', v_award.rank, 'amount', v_award.amount, 'message', v_award.message,
          'editedAt', ctt_live_ms(v_award.edited_at)
        );
      else
        v_result := jsonb_build_object('won', false);
      end if;
    end if;
    v_current := jsonb_build_object(
      'id', v_auction.id,
      'title', v_auction.title,
      'description', v_auction.description,
      'winners', v_auction.winners,
      'minBid', v_auction.min_bid,
      'maxBid', v_auction.max_bid,
      'status', v_auction.status,
      'openedAt', ctt_live_ms(v_auction.opened_at),
      'closedAt', ctt_live_ms(v_auction.closed_at),
      'bid', case when v_bid.id is null then null else jsonb_build_object(
        'amount', v_bid.amount,
        'byName', case when v_bid.submitted_by is null then 'Organizers (test)' else ctt_live_person_name(v_bid.submitted_by) end,
        'byMe', v_bid.submitted_by is not distinct from p_user_id,
        'at', ctt_live_ms(v_bid.submitted_at)
      ) end,
      'result', v_result
    );
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'id', x.id,
    'title', x.title,
    'publishedAt', ctt_live_ms(x.published_at),
    'amount', b.amount,
    'rank', w.rank,
    'message', w.message
  ) order by x.published_at desc), '[]'::jsonb)
  into v_history
  from ctt_live_auctions x
  left join ctt_live_bids b on b.auction_id = x.id and b.team_id = v_team.id
  left join ctt_live_awards w on w.auction_id = x.id and w.team_id = v_team.id
  where x.run_id = v_run.id and x.status = 'published' and x.id is distinct from v_auction.id;

  return jsonb_build_object(
    'visible', true,
    'serverNow', ctt_live_ms(clock_timestamp()),
    'gameName', v_game.name,
    'runName', v_run.name,
    'team', jsonb_build_object('id', v_team.id, 'number', v_team.number, 'name', v_team.name, 'members', v_members),
    'current', v_current,
    'history', v_history
  );
end;
$$;

revoke all on function ctt_live_is_accepted_competitor(uuid) from public, anon, authenticated;
revoke all on function ctt_live_add_members(uuid, uuid[], uuid) from public, anon, authenticated;
revoke all on function ctt_live_submit_bid(uuid, uuid, integer) from public, anon, authenticated;
revoke all on function ctt_live_close_auction(uuid) from public, anon, authenticated;
revoke all on function ctt_live_publish_results(uuid, jsonb) from public, anon, authenticated;
revoke all on function ctt_live_person_name(uuid) from public, anon, authenticated;
revoke all on function ctt_live_hub(uuid) from public, anon, authenticated;
revoke all on function ctt_live_competitor_view(uuid, text) from public, anon, authenticated;
grant execute on function ctt_live_is_accepted_competitor(uuid) to service_role;
grant execute on function ctt_live_add_members(uuid, uuid[], uuid) to service_role;
grant execute on function ctt_live_submit_bid(uuid, uuid, integer) to service_role;
grant execute on function ctt_live_close_auction(uuid) to service_role;
grant execute on function ctt_live_publish_results(uuid, jsonb) to service_role;
grant execute on function ctt_live_person_name(uuid) to service_role;
grant execute on function ctt_live_hub(uuid) to service_role;
grant execute on function ctt_live_competitor_view(uuid, text) to service_role;
