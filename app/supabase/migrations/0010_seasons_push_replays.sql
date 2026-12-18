-- Quarterly seasons, Firebase push tokens, five-minute game invites, and public replays.
-- All calendar boundaries use Bali time (Asia/Makassar, UTC+8).

-- ── Seasons ──────────────────────────────────────────────────
-- A season is a calendar quarter: Jan–Mar, Apr–Jun, Jul–Sep, Oct–Dec.
create or replace function public.ceki_season_start(p_at timestamptz default now())
returns date language sql stable set search_path = '' as $$
  select date_trunc('quarter', (p_at at time zone 'Asia/Makassar'))::date;
$$;

-- Points now belong to a season and expire when the quarter ends.
alter table public.player_rewards
  add column if not exists season_start date;
update public.player_rewards set season_start = public.ceki_season_start() where season_start is null;

drop function if exists public.get_my_daily_rewards();
create function public.get_my_daily_rewards()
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
    case when r.season_start = s.starts then coalesce(r.points, 0) else 0 end::bigint,
    coalesce(r.current_streak, 0)::integer,
    coalesce(r.best_streak, 0)::integer,
    r.last_claim_day,
    coalesce(r.last_claim_day = (now() at time zone 'Asia/Makassar')::date, false),
    s.starts,
    (s.starts + interval '3 months' - interval '1 day')::date
  from (select auth.uid() as user_id) u
  cross join season s
  left join public.player_rewards r on r.user_id = u.user_id
  where u.user_id is not null;
$$;

-- Reset expired points before adding new ones.
create or replace function public.ceki_roll_season(p_user uuid)
returns void language sql security definer set search_path = '' as $$
  insert into public.player_rewards (user_id, season_start) values (p_user, public.ceki_season_start())
    on conflict (user_id) do update
      set points = case when public.player_rewards.season_start is distinct from excluded.season_start then 0 else public.player_rewards.points end,
          season_start = excluded.season_start;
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
  if v_user is null then raise exception 'Masuk untuk mengambil poin harian.'; end if;
  if coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) then
    raise exception 'Hubungkan akun agar poin login harian dapat disimpan.';
  end if;
  perform public.ceki_roll_season(v_user);

  select pr.last_claim_day, pr.points into v_last_day, v_total
    from public.player_rewards pr where pr.user_id = v_user for update;

  if v_last_day = v_today then
    return query select false, 0,
      (select pr.current_streak from public.player_rewards pr where pr.user_id = v_user), v_total;
    return;
  end if;

  v_streak := case when v_last_day = v_today - 1
    then (select pr.current_streak + 1 from public.player_rewards pr where pr.user_id = v_user)
    else 1 end;
  v_award := 10 + case when v_streak % 7 = 0 then 25 when v_streak % 3 = 0 then 10 else 0 end;

  insert into public.player_daily_checkins (user_id, checkin_day, streak, points_awarded)
    values (v_user, v_today, v_streak, v_award);
  update public.player_rewards pr
    set points = pr.points + v_award,
        current_streak = v_streak,
        best_streak = greatest(pr.best_streak, v_streak),
        last_claim_day = v_today
    where pr.user_id = v_user
    returning pr.points into v_total;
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
  select c.reward, c.completed into v_reward, v_completed from public.get_my_daily_challenges() c where c.challenge_code = p_code;
  if not coalesce(v_completed, false) then raise exception 'Tantangan belum selesai.'; end if;
  perform public.ceki_roll_season(v_user);
  insert into public.player_daily_challenge_claims(user_id, challenge_day, challenge_code, points_awarded)
    values (v_user, v_day, p_code, v_reward) on conflict do nothing;
  if not found then
    return query select false, 0, (select pr.points from public.player_rewards pr where pr.user_id = v_user);
    return;
  end if;
  update public.player_rewards pr set points = pr.points + v_reward where pr.user_id = v_user returning pr.points into v_total;
  return query select true, v_reward, v_total;
end $$;

-- Leaderboard: daily and monthly rank wins; the quarterly season ranks points that expire with the quarter.
-- 'yearly' is no longer offered and falls back to the current season.
drop function if exists public.get_public_leaderboard(text);
create function public.get_public_leaderboard(p_period text default 'daily')
returns table(place bigint, player_id uuid, player_code text, display_name text, avatar_style text, avatar_seed text,
  matches bigint, wins bigint, draws bigint, points bigint, friend_state text, requested_by_me boolean)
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
      count(*) filter (where h.outcome = 'Nyapih')::bigint draws
    from public.game_history h, bounded b
    where h.mode = 'online' and h.played_at >= b.starts_at and h.played_at < b.ends_at
    group by h.user_id
  ), season_points as (
    select r.user_id, r.points from public.player_rewards r
    where r.season_start = public.ceki_season_start() and r.points > 0
  ), totals as (
    select coalesce(g.user_id, s.user_id) as user_id,
      coalesce(g.matches, 0) matches, coalesce(g.wins, 0) wins, coalesce(g.draws, 0) draws, coalesce(s.points, 0)::bigint points
    from games g
    full join season_points s on s.user_id = g.user_id
    cross join period p
    where p.kind = 'quarterly' or g.user_id is not null
  ), ranked as (
    select row_number() over (order by
        case when p.kind = 'quarterly' then t.points else t.wins end desc,
        t.wins desc, t.matches desc, t.user_id) place,
      t.user_id player_id, pr.player_code, pr.display_name, pr.avatar_style, pr.avatar_seed,
      t.matches, t.wins, t.draws, t.points
    from totals t join public.profiles pr on pr.id = t.user_id cross join period p
  )
  select r.place, r.player_id, r.player_code, r.display_name, r.avatar_style, r.avatar_seed,
    r.matches, r.wins, r.draws, r.points,
    case when f.status = 'accepted' then 'friend' when f.status = 'pending' and f.requested_by = auth.uid() then 'pending_sent'
      when f.status = 'pending' then 'pending_received' else 'none' end,
    coalesce(f.requested_by = auth.uid(), false)
  from ranked r left join public.player_friends f
    on f.user_low = least(auth.uid(), r.player_id) and f.user_high = greatest(auth.uid(), r.player_id)
  order by r.place limit 50;
$$;

-- ── Game invites expire after five minutes ───────────────────
alter table public.player_game_invites alter column expires_at set default (now() + interval '5 minutes');
update public.player_game_invites set expires_at = least(expires_at, created_at + interval '5 minutes') where status = 'pending';

-- ── Firebase Cloud Messaging tokens ──────────────────────────
create table if not exists public.push_tokens (
  token text primary key check (char_length(token) between 20 and 4096),
  user_id uuid not null references auth.users(id) on delete cascade,
  user_agent text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists push_tokens_user_idx on public.push_tokens(user_id);
alter table public.push_tokens enable row level security;
revoke all on public.push_tokens from public, anon, authenticated;

create or replace function public.register_push_token(p_token text, p_user_agent text default null)
returns boolean language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null then raise exception 'Masuk untuk mengaktifkan notifikasi.'; end if;
  if coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) then
    raise exception 'Masuk dengan akun agar notifikasi bisa dikirim.';
  end if;
  insert into public.push_tokens(token, user_id, user_agent)
    values (p_token, auth.uid(), left(p_user_agent, 300))
    on conflict (token) do update set user_id = excluded.user_id, user_agent = excluded.user_agent, updated_at = now();
  -- Keep the ten newest devices per player.
  delete from public.push_tokens t where t.user_id = auth.uid() and t.token not in (
    select k.token from public.push_tokens k where k.user_id = auth.uid() order by k.updated_at desc limit 10);
  return true;
end $$;

create or replace function public.unregister_push_token(p_token text)
returns boolean language plpgsql security definer set search_path = '' as $$
declare v_count integer;
begin
  delete from public.push_tokens where token = p_token and user_id = auth.uid();
  get diagnostics v_count = row_count;
  return v_count > 0;
end $$;

-- The game server listens for new notifications and relays them through Firebase.
do $$
begin
  if exists (select 1 from pg_publication where pubname = 'supabase_realtime')
    and not exists (select 1 from pg_publication_tables where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'player_notifications') then
    alter publication supabase_realtime add table public.player_notifications;
  end if;
end $$;

-- ── Public replays ───────────────────────────────────────────
create table if not exists public.game_replays (
  id uuid primary key default gen_random_uuid(),
  room_code text not null,
  room_name text not null,
  visibility text not null check (visibility in ('public', 'quick')),
  player_names text[] not null,
  winner_name text,
  result text check (result in ('Ngandang', 'Ngambah', 'Nyapih')),
  started_at timestamptz not null,
  ended_at timestamptz not null default now(),
  data jsonb not null
);
create index if not exists game_replays_recent_idx on public.game_replays(ended_at desc);
alter table public.game_replays enable row level security;
revoke all on public.game_replays from public, anon, authenticated;

create or replace function public.get_public_replays(p_limit integer default 30)
returns table(id uuid, room_name text, visibility text, player_names text[], winner_name text, result text,
  started_at timestamptz, ended_at timestamptz, move_count integer)
language sql stable security definer set search_path = '' as $$
  select r.id, r.room_name, r.visibility, r.player_names, r.winner_name, r.result, r.started_at, r.ended_at,
    coalesce((select count(*)::int from jsonb_array_elements(r.data -> 'actions') a where a ->> 'type' <> 'REORDER_HAND'), 0)
  from public.game_replays r
  where r.ended_at > now() - interval '30 days'
  order by r.ended_at desc
  limit least(greatest(coalesce(p_limit, 30), 1), 60);
$$;

create or replace function public.get_public_replay(p_id uuid)
returns table(id uuid, room_name text, player_names text[], winner_name text, result text,
  started_at timestamptz, ended_at timestamptz, data jsonb)
language sql stable security definer set search_path = '' as $$
  select r.id, r.room_name, r.player_names, r.winner_name, r.result, r.started_at, r.ended_at, r.data
  from public.game_replays r where r.id = p_id and r.ended_at > now() - interval '30 days';
$$;

revoke all on function public.ceki_roll_season(uuid) from public, anon, authenticated;
revoke all on function public.get_my_daily_rewards(), public.claim_daily_checkin(), public.claim_daily_challenge(text),
  public.get_public_leaderboard(text), public.register_push_token(text, text), public.unregister_push_token(text),
  public.get_public_replays(integer), public.get_public_replay(uuid) from public, anon;
grant execute on function public.get_my_daily_rewards(), public.claim_daily_checkin(), public.claim_daily_challenge(text),
  public.get_public_leaderboard(text), public.register_push_token(text, text), public.unregister_push_token(text)
  to authenticated;
grant execute on function public.get_public_replays(integer), public.get_public_replay(uuid) to anon, authenticated;
grant execute on function public.ceki_season_start(timestamptz) to anon, authenticated;
