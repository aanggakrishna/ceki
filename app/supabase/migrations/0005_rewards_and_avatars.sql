-- Daily rewards are claimed in the database, once per Bali calendar day.
alter table public.profiles
  add column if not exists avatar_style text not null default 'lorelei'
    check (avatar_style in ('lorelei', 'bottts', 'adventurer-neutral', 'fun-emoji')),
  add column if not exists avatar_seed text not null default encode(gen_random_bytes(8), 'hex');

create table if not exists public.player_rewards (
  user_id uuid primary key references auth.users(id) on delete cascade,
  points bigint not null default 0 check (points >= 0),
  current_streak integer not null default 0 check (current_streak >= 0),
  best_streak integer not null default 0 check (best_streak >= 0),
  last_claim_day date
);

create table if not exists public.player_daily_checkins (
  user_id uuid not null references auth.users(id) on delete cascade,
  checkin_day date not null,
  streak integer not null check (streak > 0),
  points_awarded integer not null check (points_awarded > 0),
  created_at timestamptz not null default now(),
  primary key (user_id, checkin_day)
);
create index if not exists player_daily_checkins_recent_idx
  on public.player_daily_checkins (user_id, checkin_day desc);
alter table public.player_rewards enable row level security;
alter table public.player_daily_checkins enable row level security;
revoke all on public.player_rewards, public.player_daily_checkins from public, anon, authenticated;

create or replace function public.get_my_daily_rewards()
returns table (
  points bigint,
  current_streak integer,
  best_streak integer,
  last_claim_day date,
  claimed_today boolean
)
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(r.points, 0)::bigint,
    coalesce(r.current_streak, 0)::integer,
    coalesce(r.best_streak, 0)::integer,
    r.last_claim_day,
    coalesce(r.last_claim_day = (now() at time zone 'Asia/Makassar')::date, false)
  from (select auth.uid() as user_id) u
  left join public.player_rewards r on r.user_id = u.user_id
  where u.user_id is not null;
$$;

create or replace function public.claim_daily_checkin()
returns table (
  claimed boolean,
  points_awarded integer,
  current_streak integer,
  total_points bigint
)
language plpgsql
security definer
set search_path = ''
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
  insert into public.player_rewards (user_id) values (v_user) on conflict (user_id) do nothing;
  select r.last_claim_day, r.points into v_last_day, v_total
    from public.player_rewards r where r.user_id = v_user for update;

  if v_last_day = v_today then
    return query select false, 0, (select pr.current_streak from public.player_rewards pr where pr.user_id = v_user), v_total;
    return;
  end if;

  v_streak := case when v_last_day = v_today - 1
    then (select pr.current_streak + 1 from public.player_rewards pr where pr.user_id = v_user)
    else 1 end;
  v_award := 10 + case when v_streak % 7 = 0 then 25 when v_streak % 3 = 0 then 10 else 0 end;

  insert into public.player_daily_checkins (user_id, checkin_day, streak, points_awarded)
    values (v_user, v_today, v_streak, v_award);
  update public.player_rewards r set points = r.points + v_award,
    current_streak = v_streak, best_streak = greatest(r.best_streak, v_streak),
    last_claim_day = v_today
    where r.user_id = v_user returning r.points into v_total;
  return query select true, v_award, v_streak, v_total;
end;
$$;

-- Keep public player lists small. Avatar identity is exposed without auth email.
drop function if exists public.get_public_leaderboard(text);
create function public.get_public_leaderboard(p_period text default 'daily')
returns table (
  place bigint, player_id uuid, player_code text, display_name text,
  avatar_style text, avatar_seed text, matches bigint, wins bigint, draws bigint,
  friend_state text, requested_by_me boolean
)
language sql stable security definer set search_path = ''
as $$
  with bounds as (
    select case p_period when 'monthly' then date_trunc('month', now())
      when 'yearly' then date_trunc('year', now()) else date_trunc('day', now()) end as starts_at
  ), totals as (
    select h.user_id, count(*)::bigint as matches,
      count(*) filter (where h.outcome in ('Ngandang', 'Ngambah'))::bigint as wins,
      count(*) filter (where h.outcome = 'Nyapih')::bigint as draws
    from public.game_history h, bounds b
    where h.played_at >= b.starts_at and h.played_at < case p_period
      when 'monthly' then b.starts_at + interval '1 month'
      when 'yearly' then b.starts_at + interval '1 year'
      else b.starts_at + interval '1 day' end
    group by h.user_id
  ), ranked as (
    select row_number() over (order by t.wins desc, t.matches desc, t.user_id) as place,
      t.user_id as player_id, p.player_code, p.display_name, p.avatar_style, p.avatar_seed,
      t.matches, t.wins, t.draws
    from totals t join public.profiles p on p.id = t.user_id
  )
  select r.place, r.player_id, r.player_code, r.display_name, r.avatar_style, r.avatar_seed,
    r.matches, r.wins, r.draws,
    case when f.status = 'accepted' then 'friend'
      when f.status = 'pending' and f.requested_by = auth.uid() then 'pending_sent'
      when f.status = 'pending' then 'pending_received' else 'none' end,
    coalesce(f.requested_by = auth.uid(), false)
  from ranked r left join public.player_friends f
    on f.user_low = least(auth.uid(), r.player_id) and f.user_high = greatest(auth.uid(), r.player_id)
  order by r.place limit 50;
$$;

drop function if exists public.search_public_players(text);
create function public.search_public_players(p_query text)
returns table (
  player_id uuid, player_code text, display_name text, avatar_style text, avatar_seed text,
  matches bigint, wins bigint, losses bigint, draws bigint, friend_state text, requested_by_me boolean
)
language sql stable security definer set search_path = ''
as $$
  with query_text as (
    select left(replace(replace(replace(trim(coalesce(p_query, '')), '%', ''), '_', ''), chr(92), ''), 60) as q
  ), matched as (
    select p.id, p.player_code, p.display_name, p.avatar_style, p.avatar_seed
    from public.profiles p, query_text q
    where auth.uid() is not null and p.id <> auth.uid() and char_length(q.q) >= 2
      and (lower(p.player_code) like lower(q.q) || '%' or lower(p.display_name) like lower(q.q) || '%')
    order by case when lower(p.player_code) like lower(q.q) || '%' then 0 else 1 end, lower(p.display_name)
    limit 20
  )
  select m.id, m.player_code, m.display_name, m.avatar_style, m.avatar_seed,
    coalesce(s.matches, 0)::bigint, coalesce(s.wins, 0)::bigint,
    coalesce(s.losses, 0)::bigint, coalesce(s.draws, 0)::bigint,
    case when f.status = 'accepted' then 'friend'
      when f.status = 'pending' and f.requested_by = auth.uid() then 'pending_sent'
      when f.status = 'pending' then 'pending_received' else 'none' end,
    coalesce(f.requested_by = auth.uid(), false)
  from matched m
  left join lateral (
    select count(*)::bigint as matches,
      count(*) filter (where h.outcome in ('Ngandang', 'Ngambah'))::bigint as wins,
      count(*) filter (where h.outcome = 'Kalah')::bigint as losses,
      count(*) filter (where h.outcome = 'Nyapih')::bigint as draws
    from public.game_history h where h.user_id = m.id
  ) s on true
  left join public.player_friends f
    on f.user_low = least(auth.uid(), m.id) and f.user_high = greatest(auth.uid(), m.id);
$$;

drop function if exists public.get_public_player_stats(uuid);
create function public.get_public_player_stats(p_player_id uuid)
returns table (
  player_id uuid, player_code text, display_name text, avatar_style text, avatar_seed text,
  matches bigint, wins bigint, losses bigint, draws bigint, ngandang bigint, ngambah bigint,
  online_matches bigint, offline_matches bigint, friend_state text
)
language sql stable security definer set search_path = ''
as $$
  select p.id, p.player_code, p.display_name, p.avatar_style, p.avatar_seed,
    count(h.id)::bigint,
    count(*) filter (where h.outcome in ('Ngandang', 'Ngambah'))::bigint,
    count(*) filter (where h.outcome = 'Kalah')::bigint,
    count(*) filter (where h.outcome = 'Nyapih')::bigint,
    count(*) filter (where h.outcome = 'Ngandang')::bigint,
    count(*) filter (where h.outcome = 'Ngambah')::bigint,
    count(*) filter (where h.mode = 'online')::bigint,
    count(*) filter (where h.mode = 'offline')::bigint,
    case when f.status = 'accepted' then 'friend'
      when f.status = 'pending' and f.requested_by = auth.uid() then 'pending_sent'
      when f.status = 'pending' then 'pending_received' else 'none' end
  from public.profiles p
  left join public.game_history h on h.user_id = p.id
  left join public.player_friends f on f.user_low = least(auth.uid(), p.id) and f.user_high = greatest(auth.uid(), p.id)
  where auth.uid() is not null and p.id = p_player_id
  group by p.id, p.player_code, p.display_name, p.avatar_style, p.avatar_seed, f.status, f.requested_by;
$$;

drop function if exists public.get_my_friends();
create function public.get_my_friends()
returns table (
  friend_id uuid, player_code text, display_name text, avatar_style text, avatar_seed text,
  status text, requested_by uuid, created_at timestamptz
)
language sql stable security definer set search_path = ''
as $$
  select p.id, p.player_code, p.display_name, p.avatar_style, p.avatar_seed,
    f.status, f.requested_by, f.created_at
  from public.player_friends f
  join public.profiles p on p.id = case when f.user_low = auth.uid() then f.user_high else f.user_low end
  where auth.uid() is not null and auth.uid() in (f.user_low, f.user_high)
  order by case when f.status = 'pending' and f.requested_by <> auth.uid() then 0
    when f.status = 'accepted' then 1 else 2 end, lower(p.display_name);
$$;

revoke all on function public.get_my_daily_rewards(), public.claim_daily_checkin() from public, anon;
grant execute on function public.get_my_daily_rewards(), public.claim_daily_checkin() to authenticated;
revoke all on function public.get_public_leaderboard(text), public.search_public_players(text),
  public.get_public_player_stats(uuid), public.get_my_friends() from public, anon;
grant execute on function public.get_public_leaderboard(text), public.search_public_players(text),
  public.get_public_player_stats(uuid), public.get_my_friends() to authenticated;
