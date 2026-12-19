-- Ranked seasons with Poin Rank (RP), a permanent season archive with rewards,
-- a coin wallet that never expires, switchable avatar frames, and tables ready
-- for Google Play Billing.
--
-- Also fixes four problems in earlier migrations:
--   * clients could insert their own game_history rows (fake wins);
--   * tables filled with bots counted for rankings;
--   * game_key reused the 4-letter room code, so later matches were dropped;
--   * guest (anonymous) accounts could claim daily challenge rewards.
--
-- All calendar boundaries use Bali time (Asia/Makassar, UTC+8).

-- ── 1. Match history is written by the game server only ──────
drop policy if exists "Players can insert own game history" on public.game_history;
revoke insert on public.game_history from authenticated;
revoke usage, select on sequence public.game_history_id_seq from authenticated;

-- match_id is a fresh UUID per game; game_key becomes 'online:<match_id>'.
-- human_opponents is null for rows written before this migration.
alter table public.game_history
  add column if not exists match_id uuid,
  add column if not exists human_opponents smallint check (human_opponents between 0 and 4),
  add column if not exists ranked boolean not null default false;

-- ── 2. Seasons ───────────────────────────────────────────────
create table if not exists public.seasons (
  id integer generated always as identity primary key,
  name text not null,
  starts_at timestamptz not null unique,
  ends_at timestamptz not null,
  status text not null default 'active' check (status in ('active', 'closed')),
  closed_at timestamptz,
  check (ends_at > starts_at)
);
alter table public.seasons enable row level security;
revoke all on public.seasons from public, anon, authenticated;

-- "Musim Okt–Des 2026" for the quarter starting on p_start.
create or replace function public.ceki_season_name(p_start date)
returns text language sql immutable set search_path = '' as $$
  select 'Musim '
    || (array['Jan','Feb','Mar','Apr','Mei','Jun','Jul','Agu','Sep','Okt','Nov','Des'])[extract(month from p_start)::int]
    || '–'
    || (array['Jan','Feb','Mar','Apr','Mei','Jun','Jul','Agu','Sep','Okt','Nov','Des'])[extract(month from p_start)::int + 2]
    || ' ' || extract(year from p_start)::int;
$$;

-- Instant the current quarter started, in Bali time.
create or replace function public.ceki_current_season_starts_at()
returns timestamptz language sql stable set search_path = '' as $$
  select public.ceki_season_start()::timestamp at time zone 'Asia/Makassar';
$$;

-- ── 3. Tiers ─────────────────────────────────────────────────
-- Kepeng 0–199, Slaka 200–499, Mas 500–899, Mirah 900–1399, Gelungan 1400–1999, Raja Ceki 2000+.
-- Divisions III/II/I are derived from RP in the app (shared/src/rank.ts).
create or replace function public.ceki_rank_tier(p_rp integer)
returns text language sql immutable set search_path = '' as $$
  select case when p_rp >= 2000 then 'raja' when p_rp >= 1400 then 'gelungan' when p_rp >= 900 then 'mirah'
    when p_rp >= 500 then 'mas' when p_rp >= 200 then 'slaka' else 'kepeng' end;
$$;

create or replace function public.ceki_rank_floor(p_rp integer)
returns integer language sql immutable set search_path = '' as $$
  select case when p_rp >= 2000 then 2000 when p_rp >= 1400 then 1400 when p_rp >= 900 then 900
    when p_rp >= 500 then 500 when p_rp >= 200 then 200 else 0 end;
$$;

-- ── 4. Season standings, RP ledger and archive ───────────────
create table if not exists public.player_season_stats (
  user_id uuid not null references auth.users(id) on delete cascade,
  season_id integer not null references public.seasons(id) on delete cascade,
  rp integer not null default 0 check (rp >= 0),
  peak_rp integer not null default 0 check (peak_rp >= 0),
  start_rp integer not null default 0 check (start_rp >= 0),
  matches integer not null default 0,
  wins integer not null default 0,
  losses integer not null default 0,
  draws integer not null default 0,
  ngandang integer not null default 0,
  ngambah integer not null default 0,
  updated_at timestamptz not null default now(),
  primary key (user_id, season_id)
);
create index if not exists player_season_stats_board_idx
  on public.player_season_stats (season_id, rp desc, peak_rp desc, wins desc);

-- One row per ranked player per match. unique(match_id, user_id) makes recording idempotent.
create table if not exists public.rank_point_ledger (
  id bigint generated always as identity primary key,
  match_id uuid not null,
  user_id uuid not null references auth.users(id) on delete cascade,
  season_id integer not null references public.seasons(id) on delete cascade,
  outcome text not null check (outcome in ('Ngandang', 'Ngambah', 'Kalah', 'Nyapih')),
  human_opponents smallint not null,
  opponents_key text not null,
  delta integer not null,
  rp_before integer not null,
  rp_after integer not null,
  reasons text[] not null default '{}',
  created_at timestamptz not null default now(),
  unique (match_id, user_id)
);
create index if not exists rank_point_ledger_user_recent_idx
  on public.rank_point_ledger (user_id, created_at desc);

-- Permanent result of every ranked player in a closed season.
create table if not exists public.season_results (
  user_id uuid not null references auth.users(id) on delete cascade,
  season_id integer not null references public.seasons(id) on delete cascade,
  final_rp integer not null,
  peak_rp integer not null,
  final_tier text not null,
  peak_tier text not null,
  global_place integer not null,
  region text,
  region_place integer,
  matches integer not null,
  wins integer not null,
  ngandang integer not null,
  ngambah integer not null,
  coins_awarded integer not null default 0,
  frame_codes text[] not null default '{}',
  archived_at timestamptz not null default now(),
  primary key (user_id, season_id)
);

alter table public.player_season_stats enable row level security;
alter table public.rank_point_ledger enable row level security;
alter table public.season_results enable row level security;
revoke all on public.player_season_stats, public.rank_point_ledger, public.season_results
  from public, anon, authenticated;

-- Starting RP for a player's first ranked match in a season:
-- half of the last archived RP, rounded down to that tier's floor (soft reset).
create or replace function public.ceki_seed_rp(p_user uuid, p_before timestamptz)
returns integer language sql stable security definer set search_path = '' as $$
  select coalesce((
    select public.ceki_rank_floor(r.final_rp / 2)
    from public.season_results r join public.seasons s on s.id = r.season_id
    where r.user_id = p_user and s.starts_at < p_before
    order by s.starts_at desc limit 1
  ), 0);
$$;

-- RP a player has right now in the current season (seeded value before their first match).
create or replace function public.ceki_current_rp(p_user uuid)
returns integer language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select st.rp from public.player_season_stats st join public.seasons s on s.id = st.season_id
      where st.user_id = p_user and s.starts_at = public.ceki_current_season_starts_at()),
    public.ceki_seed_rp(p_user, public.ceki_current_season_starts_at()));
$$;

-- Public RP for badges. Guest accounts have no rank.
create or replace function public.ceki_public_rank_rp(p_user uuid)
returns integer language sql stable security definer set search_path = '' as $$
  select case when u.is_anonymous then null else public.ceki_current_rp(u.id) end
  from auth.users u where u.id = p_user;
$$;

-- ── 5. Coins: spendable, never expire ────────────────────────
create table if not exists public.player_wallet (
  user_id uuid primary key references auth.users(id) on delete cascade,
  coins bigint not null default 0 check (coins >= 0),
  updated_at timestamptz not null default now()
);

create table if not exists public.coin_ledger (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  delta integer not null check (delta <> 0),
  balance_after bigint not null check (balance_after >= 0),
  reason text not null check (reason in ('checkin', 'challenge', 'season_reward', 'migration', 'purchase', 'refund', 'spend', 'admin')),
  ref text,
  created_at timestamptz not null default now(),
  unique (user_id, reason, ref)
);
create index if not exists coin_ledger_user_recent_idx on public.coin_ledger (user_id, created_at desc);

alter table public.player_wallet enable row level security;
alter table public.coin_ledger enable row level security;
revoke all on public.player_wallet, public.coin_ledger from public, anon, authenticated;

-- Adds (or removes) coins once per (user, reason, ref). Returns the new balance,
-- or null when this (reason, ref) was already applied.
create or replace function public.ceki_credit_coins(p_user uuid, p_delta integer, p_reason text, p_ref text)
returns bigint language plpgsql security definer set search_path = '' as $$
declare v_balance bigint;
begin
  if p_delta = 0 then
    return (select w.coins from public.player_wallet w where w.user_id = p_user);
  end if;
  insert into public.player_wallet (user_id) values (p_user) on conflict (user_id) do nothing;
  select w.coins into v_balance from public.player_wallet w where w.user_id = p_user for update;
  if v_balance + p_delta < 0 then raise exception 'Koin tidak cukup.'; end if;
  insert into public.coin_ledger (user_id, delta, balance_after, reason, ref)
    values (p_user, p_delta, v_balance + p_delta, p_reason, p_ref)
    on conflict (user_id, reason, ref) do nothing;
  if not found then return null; end if;
  update public.player_wallet w set coins = w.coins + p_delta, updated_at = now()
    where w.user_id = p_user returning w.coins into v_balance;
  return v_balance;
end $$;

-- Points earned this season become coins 1:1. Older seasons' points had already expired.
do $$
declare r record;
begin
  for r in select pr.user_id, pr.points from public.player_rewards pr
    where pr.points > 0 and pr.season_start = public.ceki_season_start()
  loop
    perform public.ceki_credit_coins(r.user_id, r.points::integer, 'migration', 'player_rewards');
  end loop;
end $$;

-- Check-in and challenges now pay coins. Column names stay the same so
-- older cached app versions keep working ("points" now carries coins).
drop function if exists public.ceki_roll_season(uuid);

create or replace function public.get_my_daily_rewards()
returns table (
  points bigint,
  current_streak integer,
  best_streak integer,
  last_claim_day date,
  claimed_today boolean,
  season_start date,
  season_end date
)
language sql stable security definer set search_path = ''
as $$
  with season as (select public.ceki_season_start() as starts)
  select
    coalesce(w.coins, 0)::bigint,
    coalesce(r.current_streak, 0)::integer,
    coalesce(r.best_streak, 0)::integer,
    r.last_claim_day,
    coalesce(r.last_claim_day = (now() at time zone 'Asia/Makassar')::date, false),
    s.starts,
    (s.starts + interval '3 months' - interval '1 day')::date
  from (select auth.uid() as user_id) u
  cross join season s
  left join public.player_rewards r on r.user_id = u.user_id
  left join public.player_wallet w on w.user_id = u.user_id
  where u.user_id is not null;
$$;

create or replace function public.claim_daily_checkin()
returns table (claimed boolean, points_awarded integer, current_streak integer, total_points bigint)
language plpgsql security definer set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_today date := (now() at time zone 'Asia/Makassar')::date;
  v_last_day date;
  v_streak integer;
  v_award integer;
  v_total bigint;
begin
  if v_user is null then raise exception 'Masuk untuk mengambil koin harian.'; end if;
  if coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) then
    raise exception 'Hubungkan akun agar koin login harian dapat disimpan.';
  end if;
  insert into public.player_rewards (user_id) values (v_user) on conflict (user_id) do nothing;
  select pr.last_claim_day into v_last_day
    from public.player_rewards pr where pr.user_id = v_user for update;

  if v_last_day = v_today then
    return query select false, 0,
      (select pr.current_streak from public.player_rewards pr where pr.user_id = v_user),
      (select coalesce(w.coins, 0) from public.player_wallet w where w.user_id = v_user)::bigint;
    return;
  end if;

  v_streak := case when v_last_day = v_today - 1
    then (select pr.current_streak + 1 from public.player_rewards pr where pr.user_id = v_user)
    else 1 end;
  v_award := 10 + case when v_streak % 7 = 0 then 25 when v_streak % 3 = 0 then 10 else 0 end;

  insert into public.player_daily_checkins (user_id, checkin_day, streak, points_awarded)
    values (v_user, v_today, v_streak, v_award);
  update public.player_rewards pr
    set current_streak = v_streak,
        best_streak = greatest(pr.best_streak, v_streak),
        last_claim_day = v_today
    where pr.user_id = v_user;
  v_total := coalesce(public.ceki_credit_coins(v_user, v_award, 'checkin', v_today::text),
    (select w.coins from public.player_wallet w where w.user_id = v_user));
  return query select true, v_award, v_streak, v_total;
end;
$$;

create or replace function public.claim_daily_challenge(p_code text)
returns table(claimed boolean, points_awarded integer, total_points bigint)
language plpgsql security definer set search_path = '' as $$
declare v_user uuid := auth.uid(); v_day date := (now() at time zone 'Asia/Makassar')::date;
  v_reward integer; v_completed boolean; v_total bigint;
begin
  if v_user is null then raise exception 'Masuk untuk mengambil tantangan harian.'; end if;
  if coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) then
    raise exception 'Hubungkan akun agar hadiah tantangan dapat disimpan.';
  end if;
  select c.reward, c.completed into v_reward, v_completed from public.get_my_daily_challenges() c where c.challenge_code = p_code;
  if not coalesce(v_completed, false) then raise exception 'Tantangan belum selesai.'; end if;
  insert into public.player_daily_challenge_claims(user_id, challenge_day, challenge_code, points_awarded)
    values (v_user, v_day, p_code, v_reward) on conflict do nothing;
  if not found then
    return query select false, 0, (select coalesce(w.coins, 0) from public.player_wallet w where w.user_id = v_user)::bigint;
    return;
  end if;
  v_total := coalesce(public.ceki_credit_coins(v_user, v_reward, 'challenge', v_day::text || ':' || p_code),
    (select w.coins from public.player_wallet w where w.user_id = v_user));
  return query select true, v_reward, v_total;
end $$;

-- ── 6. Avatar frames ─────────────────────────────────────────
-- Built-in frames: 'rank' (follows the current tier) and 'none'.
-- Season rewards: 'season-<id>-<tier>', 'season-<id>-top10', 'season-<id>-juara'.
create table if not exists public.player_items (
  user_id uuid not null references auth.users(id) on delete cascade,
  item_code text not null check (item_code ~ '^[a-z0-9-]{1,64}$'),
  item_type text not null check (item_type in ('frame')),
  source text not null check (source in ('season_reward', 'purchase', 'admin')),
  season_id integer references public.seasons(id) on delete set null,
  acquired_at timestamptz not null default now(),
  primary key (user_id, item_code)
);

create table if not exists public.player_cosmetics (
  user_id uuid primary key references auth.users(id) on delete cascade,
  equipped_frame text not null default 'rank',
  updated_at timestamptz not null default now()
);

alter table public.player_items enable row level security;
alter table public.player_cosmetics enable row level security;
revoke all on public.player_items, public.player_cosmetics from public, anon, authenticated;

create or replace function public.ceki_public_frame(p_user uuid)
returns text language sql stable security definer set search_path = '' as $$
  select coalesce((select c.equipped_frame from public.player_cosmetics c where c.user_id = p_user), 'rank');
$$;

create or replace function public.get_my_frames()
returns table (frame_code text, season_id integer, season_name text, acquired_at timestamptz, equipped boolean)
language sql stable security definer set search_path = '' as $$
  with eq as (select public.ceki_public_frame(auth.uid()) as code where auth.uid() is not null)
  select v.code, null::integer, null::text, null::timestamptz, v.code = eq.code
    from (values ('rank'), ('none')) v(code), eq
  union all
  select i.item_code, i.season_id, s.name, i.acquired_at, i.item_code = eq.code
    from public.player_items i left join public.seasons s on s.id = i.season_id, eq
    where i.user_id = auth.uid() and i.item_type = 'frame';
$$;

create or replace function public.set_my_frame(p_code text)
returns text language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) then
    raise exception 'Masuk dengan akun untuk memakai bingkai.';
  end if;
  if p_code is null or (p_code not in ('rank', 'none') and not exists (
    select 1 from public.player_items i
    where i.user_id = auth.uid() and i.item_code = p_code and i.item_type = 'frame'
  )) then
    raise exception 'Bingkai ini belum kamu miliki.';
  end if;
  insert into public.player_cosmetics (user_id, equipped_frame) values (auth.uid(), p_code)
    on conflict (user_id) do update set equipped_frame = excluded.equipped_frame, updated_at = now();
  return p_code;
end $$;

-- ── 7. Closing and opening seasons ───────────────────────────
-- Archive every ranked player, hand out rewards, then mark the season closed.
-- Rewards follow the highest tier reached, so playing on never costs a reward.
create or replace function public.close_season(p_season_id integer)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  v_status text;
  v_count integer := 0;
  v_coins integer;
  v_frames text[];
  r record;
begin
  select s.status into v_status from public.seasons s where s.id = p_season_id for update;
  if v_status is null or v_status = 'closed' then return 0; end if;

  insert into public.season_results (user_id, season_id, final_rp, peak_rp, final_tier, peak_tier,
    global_place, region, region_place, matches, wins, ngandang, ngambah)
  select st.user_id, st.season_id, st.rp, st.peak_rp,
    public.ceki_rank_tier(st.rp), public.ceki_rank_tier(st.peak_rp),
    row_number() over (order by st.rp desc, st.peak_rp desc, st.wins desc, st.user_id),
    p.location_region,
    case when p.location_region is not null then row_number() over (
      partition by p.location_region order by st.rp desc, st.peak_rp desc, st.wins desc, st.user_id) end,
    st.matches, st.wins, st.ngandang, st.ngambah
  from public.player_season_stats st
  left join public.profiles p on p.id = st.user_id
  where st.season_id = p_season_id and st.matches > 0
  on conflict (user_id, season_id) do nothing;

  for r in select sr.* from public.season_results sr where sr.season_id = p_season_id loop
    v_coins := case r.peak_tier when 'raja' then 800 when 'gelungan' then 500 when 'mirah' then 350
      when 'mas' then 200 when 'slaka' then 100 else 50 end;
    v_frames := array['season-' || p_season_id || '-' || r.peak_tier];
    if r.global_place <= 10 then v_frames := v_frames || ('season-' || p_season_id || '-top10'); end if;
    if r.region_place = 1 and r.matches >= 10 then v_frames := v_frames || ('season-' || p_season_id || '-juara'); end if;

    insert into public.player_items (user_id, item_code, item_type, source, season_id)
      select r.user_id, f, 'frame', 'season_reward', p_season_id from unnest(v_frames) f
      on conflict (user_id, item_code) do nothing;
    perform public.ceki_credit_coins(r.user_id, v_coins, 'season_reward', p_season_id::text);
    update public.season_results sr set coins_awarded = v_coins, frame_codes = v_frames
      where sr.user_id = r.user_id and sr.season_id = p_season_id;
    v_count := v_count + 1;
  end loop;

  update public.seasons s set status = 'closed', closed_at = now() where s.id = p_season_id;
  return v_count;
end $$;

-- Idempotent: closes every season that has ended and opens the current one.
-- The game server calls it at startup, every hour, and before recording a match.
create or replace function public.ensure_current_season()
returns integer language plpgsql security definer set search_path = '' as $$
declare
  v_start date := public.ceki_season_start();
  v_starts_at timestamptz := public.ceki_current_season_starts_at();
  v_id integer;
  v_old integer;
begin
  select s.id into v_id from public.seasons s where s.starts_at = v_starts_at and s.status = 'active';
  if v_id is not null and not exists (
    select 1 from public.seasons s where s.status = 'active' and s.ends_at <= now()
  ) then
    return v_id;
  end if;

  perform pg_advisory_xact_lock(hashtext('ceki_season_rollover'));
  for v_old in select s.id from public.seasons s where s.status = 'active' and s.ends_at <= now() order by s.starts_at loop
    perform public.close_season(v_old);
  end loop;
  insert into public.seasons (name, starts_at, ends_at)
    values (public.ceki_season_name(v_start), v_starts_at,
      (v_start + interval '3 months')::timestamp at time zone 'Asia/Makassar')
    on conflict (starts_at) do nothing;
  select s.id into v_id from public.seasons s where s.starts_at = v_starts_at;
  return v_id;
end $$;

select public.ensure_current_season();

-- ── 8. Recording a finished online match ─────────────────────
-- Called by the game server (service role) once per finished match.
-- p_players: [{ "id", "name", "kind": "human"|"bot", "mecari", "nyaga", "connected" }]
--
-- Poin Rank per ranked player (only signed-in accounts; only human opponents with an account count):
--   Ngambah +10 per opponent, Ngandang +15 per opponent, first win of the day x2
--   Nyapih +2
--   Kalah -8, or 0 below Mas (Kepeng and Slaka are protected); +2 each for reaching mecari / nyaga
--   Same opponents more than 5 times today: gains are halved
--   Not connected when the match ended (left or AFK): -8
create or replace function public.record_online_match(
  p_match_id uuid, p_room_code text, p_result text, p_winner_id text, p_players jsonb)
returns table (player_id uuid, is_ranked boolean, match_outcome text, rp_delta integer,
  rp_from integer, rp_to integer, notes text[])
language plpgsql security definer set search_path = '' as $$
declare
  v_season integer;
  v_starts_at timestamptz := public.ceki_current_season_starts_at();
  v_today date := (now() at time zone 'Asia/Makassar')::date;
  v_total integer := jsonb_array_length(p_players);
  v_humans integer;
  p record;
  v_outcome text;
  v_opp_key text;
  v_ranked_opp integer;
  v_ranked boolean;
  v_before integer;
  v_after integer;
  v_delta integer;
  v_reasons text[];
  v_existing record;
begin
  v_season := public.ensure_current_season();
  select count(*) into v_humans from jsonb_to_recordset(p_players) x(kind text) where x.kind = 'human';

  for p in
    select u.id as uid, coalesce(u.is_anonymous, false) as anon, x.name,
      coalesce(x.mecari, false) as mecari, coalesce(x.nyaga, false) as nyaga, coalesce(x.connected, true) as connected
    from jsonb_to_recordset(p_players) x(id text, name text, kind text, mecari boolean, nyaga boolean, connected boolean)
    join auth.users u on u.id::text = x.id
    where x.kind = 'human'
  loop
    v_outcome := case when p_result = 'Nyapih' then 'Nyapih'
      when p.uid::text = p_winner_id then coalesce(p_result, 'Ngambah') else 'Kalah' end;

    select coalesce(string_agg(u.id::text, ',' order by u.id::text), ''), count(u.id)
      into v_opp_key, v_ranked_opp
      from jsonb_to_recordset(p_players) x(id text, kind text)
      join auth.users u on u.id::text = x.id
      where x.kind = 'human' and x.id <> p.uid::text and not coalesce(u.is_anonymous, false);

    v_ranked := p_match_id is not null and not p.anon and v_ranked_opp >= 1;

    insert into public.game_history (user_id, game_key, mode, room_code, outcome, opponent_count, opponents,
      mecari_reached, nyaga_reached, match_id, human_opponents, ranked)
    values (p.uid, 'online:' || coalesce(p_match_id::text, p_room_code), 'online', p_room_code, v_outcome,
      greatest(0, least(4, v_total - 1)),
      coalesce((select array_agg(x.name) from jsonb_to_recordset(p_players) x(id text, name text) where x.id is distinct from p.uid::text), '{}'),
      p.mecari, p.nyaga, p_match_id, greatest(0, least(4, v_humans - 1)), v_ranked)
    on conflict (user_id, game_key) do nothing;

    if not v_ranked then
      v_before := case when p.anon then null else public.ceki_current_rp(p.uid) end;
      return query select p.uid, false, v_outcome, 0, v_before, v_before,
        array[case when p_match_id is null then 'legacy' when p.anon then 'guest' else 'no_ranked_opponents' end];
      continue;
    end if;

    select l.delta, l.rp_before, l.rp_after, l.reasons into v_existing
      from public.rank_point_ledger l where l.match_id = p_match_id and l.user_id = p.uid;
    if found then
      return query select p.uid, true, v_outcome, v_existing.delta, v_existing.rp_before, v_existing.rp_after, v_existing.reasons;
      continue;
    end if;

    insert into public.player_season_stats (user_id, season_id, rp, peak_rp, start_rp)
      select p.uid, v_season, s.seed, s.seed, s.seed
      from (select public.ceki_seed_rp(p.uid, v_starts_at) as seed) s
      on conflict (user_id, season_id) do nothing;
    select st.rp into v_before from public.player_season_stats st
      where st.user_id = p.uid and st.season_id = v_season for update;

    v_reasons := '{}';
    if v_outcome in ('Ngandang', 'Ngambah') then
      v_delta := (case when v_outcome = 'Ngandang' then 15 else 10 end) * v_ranked_opp;
      v_reasons := array[lower(v_outcome)];
      if not exists (
        select 1 from public.rank_point_ledger l
        where l.user_id = p.uid and l.outcome in ('Ngandang', 'Ngambah')
          and (l.created_at at time zone 'Asia/Makassar')::date = v_today
      ) then
        v_delta := v_delta * 2;
        v_reasons := v_reasons || 'first_win'::text;
      end if;
    elsif v_outcome = 'Nyapih' then
      v_delta := 2;
      v_reasons := array['nyapih'];
    else
      if v_before < 500 then
        v_delta := 0;
        v_reasons := array['loss_protected'];
      else
        v_delta := -8;
        v_reasons := array['loss'];
      end if;
      if p.mecari then v_delta := v_delta + 2; v_reasons := v_reasons || 'mecari'::text; end if;
      if p.nyaga then v_delta := v_delta + 2; v_reasons := v_reasons || 'nyaga'::text; end if;
    end if;

    if v_delta > 0 and (
      select count(*) from public.rank_point_ledger l
      where l.user_id = p.uid and l.opponents_key = v_opp_key
        and (l.created_at at time zone 'Asia/Makassar')::date = v_today
    ) >= 5 then
      v_delta := v_delta / 2;
      v_reasons := v_reasons || 'repeat_opponents'::text;
    end if;

    if not p.connected then
      v_delta := v_delta - 8;
      v_reasons := v_reasons || 'left'::text;
    end if;

    v_after := greatest(0, v_before + v_delta);
    update public.player_season_stats st set
      rp = v_after,
      peak_rp = greatest(st.peak_rp, v_after),
      matches = st.matches + 1,
      wins = st.wins + (v_outcome in ('Ngandang', 'Ngambah'))::int,
      losses = st.losses + (v_outcome = 'Kalah')::int,
      draws = st.draws + (v_outcome = 'Nyapih')::int,
      ngandang = st.ngandang + (v_outcome = 'Ngandang')::int,
      ngambah = st.ngambah + (v_outcome = 'Ngambah')::int,
      updated_at = now()
    where st.user_id = p.uid and st.season_id = v_season;

    insert into public.rank_point_ledger (match_id, user_id, season_id, outcome, human_opponents, opponents_key,
      delta, rp_before, rp_after, reasons)
    values (p_match_id, p.uid, v_season, v_outcome, v_ranked_opp, v_opp_key, v_after - v_before, v_before, v_after, v_reasons);

    return query select p.uid, true, v_outcome, v_after - v_before, v_before, v_after, v_reasons;
  end loop;
end $$;

-- Avatar, frame and RP for table seats (game server only).
create or replace function public.get_seat_cosmetics(p_user_ids uuid[])
returns table (user_id uuid, avatar_style text, avatar_seed text, frame_code text, rank_rp integer)
language sql stable security definer set search_path = '' as $$
  select p.id, p.avatar_style, p.avatar_seed, public.ceki_public_frame(p.id), public.ceki_public_rank_rp(p.id)
  from public.profiles p where p.id = any(p_user_ids);
$$;

-- ── 9. Player-facing reads ───────────────────────────────────
create or replace function public.get_my_rank()
returns table (season_id integer, season_name text, starts_at timestamptz, ends_at timestamptz,
  rp integer, peak_rp integer, matches integer, wins integer, losses integer, draws integer,
  place bigint, eligible boolean)
language sql stable security definer set search_path = '' as $$
  with me as (
    select auth.uid() as uid, coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) as anon
  ), bounds as (
    select public.ceki_season_start() as d, public.ceki_current_season_starts_at() as s_at
  ), cur as (
    select s.id from public.seasons s, bounds b where s.starts_at = b.s_at
  ), st as (
    select x.* from public.player_season_stats x, cur, me where x.season_id = cur.id and x.user_id = me.uid
  )
  select (select cur.id from cur), public.ceki_season_name(b.d), b.s_at,
    (b.d + interval '3 months')::timestamp at time zone 'Asia/Makassar',
    coalesce(st.rp, public.ceki_seed_rp(me.uid, b.s_at)),
    coalesce(st.peak_rp, public.ceki_seed_rp(me.uid, b.s_at)),
    coalesce(st.matches, 0), coalesce(st.wins, 0), coalesce(st.losses, 0), coalesce(st.draws, 0),
    case when coalesce(st.matches, 0) > 0 then 1 + (
      select count(*) from public.player_season_stats o
      where o.season_id = st.season_id and o.matches > 0 and o.rp > st.rp) end,
    not me.anon
  from me cross join bounds b left join st on true
  where me.uid is not null;
$$;

create or replace function public.get_my_season_history()
returns table (season_id integer, season_name text, starts_at timestamptz, ends_at timestamptz,
  final_rp integer, peak_rp integer, final_tier text, peak_tier text, global_place integer,
  region text, region_place integer, matches integer, wins integer, ngandang integer, ngambah integer,
  coins_awarded integer, frame_codes text[])
language sql stable security definer set search_path = '' as $$
  select s.id, s.name, s.starts_at, s.ends_at, r.final_rp, r.peak_rp, r.final_tier, r.peak_tier,
    r.global_place, r.region, r.region_place, r.matches, r.wins, r.ngandang, r.ngambah,
    r.coins_awarded, r.frame_codes
  from public.season_results r join public.seasons s on s.id = r.season_id
  where r.user_id = auth.uid()
  order by s.starts_at desc;
$$;

-- Daily and monthly rank wins against at least one human; the quarterly season ranks RP.
drop function if exists public.get_public_leaderboard(text);
create function public.get_public_leaderboard(p_period text default 'daily')
returns table(place bigint, player_id uuid, player_code text, display_name text, avatar_style text, avatar_seed text,
  matches bigint, wins bigint, draws bigint, points bigint, friend_state text, requested_by_me boolean,
  rank_rp integer, frame_code text)
language sql stable security definer set search_path = '' as $$
  with period as (
    select case when p_period in ('quarterly', 'yearly') then 'quarterly' when p_period = 'monthly' then 'monthly' else 'daily' end as kind
  ), bounds as (
    select p.kind,
      (case p.kind when 'quarterly' then date_trunc('quarter', now() at time zone 'Asia/Makassar')
        when 'monthly' then date_trunc('month', now() at time zone 'Asia/Makassar')
        else date_trunc('day', now() at time zone 'Asia/Makassar') end) at time zone 'Asia/Makassar' as starts_at
    from period p
  ), bounded as (
    select b.kind, b.starts_at,
      case b.kind when 'quarterly' then b.starts_at + interval '3 months'
        when 'monthly' then b.starts_at + interval '1 month' else b.starts_at + interval '1 day' end as ends_at
    from bounds b
  ), games as (
    select h.user_id, count(*)::bigint matches,
      count(*) filter (where h.outcome in ('Ngandang', 'Ngambah'))::bigint wins,
      count(*) filter (where h.outcome = 'Nyapih')::bigint draws,
      0::bigint points
    from public.game_history h, bounded b
    where b.kind <> 'quarterly' and h.mode = 'online' and coalesce(h.human_opponents, 1) > 0
      and h.played_at >= b.starts_at and h.played_at < b.ends_at
    group by h.user_id
  ), season as (
    select st.user_id, st.matches::bigint, st.wins::bigint, st.draws::bigint, st.rp::bigint points
    from public.player_season_stats st
    join public.seasons s on s.id = st.season_id
    join bounded b on b.kind = 'quarterly' and s.starts_at = b.starts_at
    where st.matches > 0
  ), totals as (
    select * from games union all select * from season
  ), ranked as (
    select row_number() over (order by t.points desc, t.wins desc, t.matches desc, t.user_id) place,
      t.user_id, pr.player_code, pr.display_name, pr.avatar_style, pr.avatar_seed,
      t.matches, t.wins, t.draws, t.points
    from totals t join public.profiles pr on pr.id = t.user_id
    order by place limit 50
  )
  select r.place, r.user_id, r.player_code, r.display_name, r.avatar_style, r.avatar_seed,
    r.matches, r.wins, r.draws, r.points,
    case when f.status = 'accepted' then 'friend' when f.status = 'pending' and f.requested_by = auth.uid() then 'pending_sent'
      when f.status = 'pending' then 'pending_received' else 'none' end,
    coalesce(f.requested_by = auth.uid(), false),
    public.ceki_public_rank_rp(r.user_id),
    public.ceki_public_frame(r.user_id)
  from ranked r left join public.player_friends f
    on f.user_low = least(auth.uid(), r.user_id) and f.user_high = greatest(auth.uid(), r.user_id)
  order by r.place;
$$;

drop function if exists public.get_public_player_stats(uuid);
create function public.get_public_player_stats(p_player_id uuid)
returns table(player_id uuid, player_code text, display_name text, avatar_style text, avatar_seed text,
  matches bigint, wins bigint, losses bigint, draws bigint, ngandang bigint, ngambah bigint,
  online_matches bigint, offline_matches bigint, friend_state text, rank_rp integer, frame_code text)
language sql stable security definer set search_path = '' as $$
  select p.id, p.player_code, p.display_name, p.avatar_style, p.avatar_seed, count(h.id)::bigint,
    count(*) filter(where h.outcome in ('Ngandang','Ngambah'))::bigint,
    count(*) filter(where h.outcome='Kalah')::bigint, count(*) filter(where h.outcome='Nyapih')::bigint,
    count(*) filter(where h.outcome='Ngandang')::bigint, count(*) filter(where h.outcome='Ngambah')::bigint,
    count(h.id)::bigint, 0::bigint,
    case when f.status='accepted' then 'friend' when f.status='pending' and f.requested_by=auth.uid() then 'pending_sent'
      when f.status='pending' then 'pending_received' else 'none' end,
    public.ceki_public_rank_rp(p.id),
    public.ceki_public_frame(p.id)
  from public.profiles p left join public.game_history h on h.user_id=p.id and h.mode='online'
  left join public.player_friends f on f.user_low=least(auth.uid(),p.id) and f.user_high=greatest(auth.uid(),p.id)
  where p.id=p_player_id
  group by p.id,p.player_code,p.display_name,p.avatar_style,p.avatar_seed,f.status,f.requested_by;
$$;

-- ── 10. Google Play Billing (prepared, not active yet) ───────
-- The server verifies a purchase token with the Google Play Developer API,
-- stores it here as 'verified', then calls grant_billing_purchase().
-- Coins can only be bought, never sold, transferred or cashed out.
create table if not exists public.billing_products (
  product_id text primary key check (product_id ~ '^[a-z0-9._]{1,100}$'),
  platform text not null default 'google_play' check (platform in ('google_play')),
  kind text not null default 'coins' check (kind in ('coins')),
  coins integer not null check (coins > 0),
  active boolean not null default false,
  created_at timestamptz not null default now()
);

create table if not exists public.billing_purchases (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  platform text not null default 'google_play' check (platform in ('google_play')),
  product_id text not null references public.billing_products(product_id),
  purchase_token text not null unique,
  order_id text unique,
  status text not null default 'pending' check (status in ('pending', 'verified', 'granted', 'rejected', 'refunded')),
  coins_granted integer,
  raw_response jsonb,
  created_at timestamptz not null default now(),
  verified_at timestamptz,
  granted_at timestamptz,
  refunded_at timestamptz
);
create index if not exists billing_purchases_user_idx on public.billing_purchases (user_id, created_at desc);

alter table public.billing_products enable row level security;
alter table public.billing_purchases enable row level security;
revoke all on public.billing_products, public.billing_purchases from public, anon, authenticated;

-- Credit coins for a verified purchase exactly once.
create or replace function public.grant_billing_purchase(p_purchase_id uuid)
returns bigint language plpgsql security definer set search_path = '' as $$
declare v_purchase record; v_balance bigint;
begin
  select bp.*, pr.coins into v_purchase
    from public.billing_purchases bp join public.billing_products pr on pr.product_id = bp.product_id
    where bp.id = p_purchase_id for update of bp;
  if not found then raise exception 'Pembelian tidak ditemukan.'; end if;
  if v_purchase.status = 'granted' then
    return (select w.coins from public.player_wallet w where w.user_id = v_purchase.user_id);
  end if;
  if v_purchase.status <> 'verified' then raise exception 'Pembelian belum terverifikasi.'; end if;
  v_balance := coalesce(public.ceki_credit_coins(v_purchase.user_id, v_purchase.coins, 'purchase', p_purchase_id::text),
    (select w.coins from public.player_wallet w where w.user_id = v_purchase.user_id));
  update public.billing_purchases bp set status = 'granted', coins_granted = v_purchase.coins, granted_at = now()
    where bp.id = p_purchase_id;
  return v_balance;
end $$;

-- Take back refunded coins, as many as are still in the wallet.
create or replace function public.refund_billing_purchase(p_purchase_id uuid)
returns bigint language plpgsql security definer set search_path = '' as $$
declare v_purchase record; v_take integer; v_balance bigint;
begin
  select bp.* into v_purchase from public.billing_purchases bp where bp.id = p_purchase_id for update;
  if not found then raise exception 'Pembelian tidak ditemukan.'; end if;
  if v_purchase.status = 'refunded' then
    return (select w.coins from public.player_wallet w where w.user_id = v_purchase.user_id);
  end if;
  if v_purchase.status = 'granted' then
    select least(coalesce(w.coins, 0), coalesce(v_purchase.coins_granted, 0))::integer into v_take
      from public.player_wallet w where w.user_id = v_purchase.user_id;
    if coalesce(v_take, 0) > 0 then
      perform public.ceki_credit_coins(v_purchase.user_id, -v_take, 'refund', p_purchase_id::text);
    end if;
  end if;
  update public.billing_purchases bp set status = 'refunded', refunded_at = now() where bp.id = p_purchase_id;
  select w.coins into v_balance from public.player_wallet w where w.user_id = v_purchase.user_id;
  return coalesce(v_balance, 0);
end $$;

-- ── 11. Grants ───────────────────────────────────────────────
revoke all on function
  public.ceki_season_name(date), public.ceki_current_season_starts_at(),
  public.ceki_seed_rp(uuid, timestamptz), public.ceki_current_rp(uuid), public.ceki_public_rank_rp(uuid),
  public.ceki_public_frame(uuid), public.ceki_credit_coins(uuid, integer, text, text),
  public.close_season(integer), public.ensure_current_season(),
  public.record_online_match(uuid, text, text, text, jsonb), public.get_seat_cosmetics(uuid[]),
  public.grant_billing_purchase(uuid), public.refund_billing_purchase(uuid),
  public.get_my_rank(), public.get_my_season_history(), public.get_my_frames(), public.set_my_frame(text),
  public.get_public_leaderboard(text), public.get_public_player_stats(uuid),
  public.get_my_daily_rewards(), public.claim_daily_checkin(), public.claim_daily_challenge(text)
from public, anon, authenticated;

grant execute on function
  public.ensure_current_season(), public.close_season(integer),
  public.record_online_match(uuid, text, text, text, jsonb), public.get_seat_cosmetics(uuid[]),
  public.grant_billing_purchase(uuid), public.refund_billing_purchase(uuid)
to service_role;

grant execute on function public.ceki_rank_tier(integer), public.ceki_rank_floor(integer), public.ceki_season_name(date)
  to anon, authenticated;
grant execute on function
  public.get_my_rank(), public.get_my_season_history(), public.get_my_frames(), public.set_my_frame(text),
  public.get_public_leaderboard(text),
  public.get_my_daily_rewards(), public.claim_daily_checkin(), public.claim_daily_challenge(text)
to authenticated;
grant execute on function public.get_public_player_stats(uuid) to anon, authenticated;
