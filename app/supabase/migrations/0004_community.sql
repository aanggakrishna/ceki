-- Community features use narrow RPCs so the client never reads private auth data
-- or scans the full match-history table.
create index if not exists profiles_display_name_lower_idx
  on public.profiles (lower(display_name) text_pattern_ops);
create index if not exists profiles_player_code_lower_idx
  on public.profiles (lower(player_code) text_pattern_ops);
create index if not exists game_history_period_user_outcome_idx
  on public.game_history (played_at desc, user_id, outcome);

create table if not exists public.player_friends (
  user_low uuid not null references auth.users(id) on delete cascade,
  user_high uuid not null references auth.users(id) on delete cascade,
  status text not null check (status in ('pending', 'accepted')),
  requested_by uuid not null references auth.users(id) on delete cascade,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  primary key (user_low, user_high),
  check (user_low < user_high),
  check (requested_by in (user_low, user_high))
);
create index if not exists player_friends_low_status_idx on public.player_friends (user_low, status);
create index if not exists player_friends_high_status_idx on public.player_friends (user_high, status);
alter table public.player_friends enable row level security;
revoke all on public.player_friends from anon, authenticated, public;

create table if not exists public.player_game_invites (
  id uuid primary key default gen_random_uuid(),
  from_user uuid not null references auth.users(id) on delete cascade,
  to_user uuid not null references auth.users(id) on delete cascade,
  room_code text not null,
  room_name text not null,
  status text not null default 'pending' check (status in ('pending', 'accepted', 'declined')),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '15 minutes'),
  check (from_user <> to_user)
);
create index if not exists player_game_invites_inbox_idx
  on public.player_game_invites (to_user, created_at desc)
  where status = 'pending';
alter table public.player_game_invites enable row level security;
revoke all on public.player_game_invites from anon, authenticated, public;

create or replace function public.get_public_leaderboard(p_period text default 'daily')
returns table (
  place bigint,
  player_id uuid,
  player_code text,
  display_name text,
  matches bigint,
  wins bigint,
  draws bigint,
  friend_state text,
  requested_by_me boolean
)
language sql
stable
security definer
set search_path = ''
as $$
  with bounds as (
    select case p_period
      when 'monthly' then date_trunc('month', now())
      when 'yearly' then date_trunc('year', now())
      else date_trunc('day', now())
    end as starts_at
  ), totals as (
    select h.user_id,
      count(*)::bigint as matches,
      count(*) filter (where h.outcome in ('Ngandang', 'Ngambah'))::bigint as wins,
      count(*) filter (where h.outcome = 'Nyapih')::bigint as draws
    from public.game_history h, bounds b
    where h.played_at >= b.starts_at
      and h.played_at < case p_period
        when 'monthly' then b.starts_at + interval '1 month'
        when 'yearly' then b.starts_at + interval '1 year'
        else b.starts_at + interval '1 day'
      end
    group by h.user_id
  ), ranked as (
    select row_number() over (order by t.wins desc, t.matches desc, t.user_id) as place,
      t.user_id as player_id, p.player_code, p.display_name, t.matches, t.wins, t.draws
    from totals t join public.profiles p on p.id = t.user_id
  )
  select r.place, r.player_id, r.player_code, r.display_name, r.matches, r.wins, r.draws,
    case when f.status = 'accepted' then 'friend'
      when f.status = 'pending' and f.requested_by = auth.uid() then 'pending_sent'
      when f.status = 'pending' then 'pending_received'
      else 'none' end,
    coalesce(f.requested_by = auth.uid(), false)
  from ranked r
  left join public.player_friends f on f.user_low = least(auth.uid(), r.player_id) and f.user_high = greatest(auth.uid(), r.player_id)
  order by r.place limit 50;
$$;

create or replace function public.search_public_players(p_query text)
returns table (
  player_id uuid,
  player_code text,
  display_name text,
  matches bigint,
  wins bigint,
  losses bigint,
  draws bigint,
  friend_state text,
  requested_by_me boolean
)
language sql
stable
security definer
set search_path = ''
as $$
  with query_text as (
    select left(replace(replace(replace(trim(coalesce(p_query, '')), '%', ''), '_', ''), chr(92), ''), 60) as q
  ), matched as (
    select p.id, p.player_code, p.display_name
    from public.profiles p, query_text q
    where auth.uid() is not null and p.id <> auth.uid() and char_length(q.q) >= 2
      and (
        lower(p.player_code) like lower(q.q) || '%'
        or lower(p.display_name) like lower(q.q) || '%'
      )
    order by case when lower(p.player_code) like lower(q.q) || '%' then 0 else 1 end,
      lower(p.display_name)
    limit 20
  )
  select m.id, m.player_code, m.display_name,
    coalesce(s.matches, 0)::bigint, coalesce(s.wins, 0)::bigint,
    coalesce(s.losses, 0)::bigint, coalesce(s.draws, 0)::bigint,
    case when f.status = 'accepted' then 'friend'
      when f.status = 'pending' and f.requested_by = auth.uid() then 'pending_sent'
      when f.status = 'pending' then 'pending_received'
      else 'none' end,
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

create or replace function public.get_public_player_stats(p_player_id uuid)
returns table (
  player_id uuid,
  player_code text,
  display_name text,
  matches bigint,
  wins bigint,
  losses bigint,
  draws bigint,
  ngandang bigint,
  ngambah bigint,
  online_matches bigint,
  offline_matches bigint,
  friend_state text
)
language sql
stable
security definer
set search_path = ''
as $$
  select p.id, p.player_code, p.display_name,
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
      when f.status = 'pending' then 'pending_received'
      else 'none' end
  from public.profiles p
  left join public.game_history h on h.user_id = p.id
  left join public.player_friends f on f.user_low = least(auth.uid(), p.id) and f.user_high = greatest(auth.uid(), p.id)
  where auth.uid() is not null and p.id = p_player_id
  group by p.id, p.player_code, p.display_name, f.status, f.requested_by;
$$;

create or replace function public.get_my_friends()
returns table (
  friend_id uuid,
  player_code text,
  display_name text,
  status text,
  requested_by uuid,
  created_at timestamptz
)
language sql
stable
security definer
set search_path = ''
as $$
  select p.id, p.player_code, p.display_name, f.status, f.requested_by, f.created_at
  from public.player_friends f
  join public.profiles p on p.id = case when f.user_low = auth.uid() then f.user_high else f.user_low end
  where auth.uid() is not null and auth.uid() in (f.user_low, f.user_high)
  order by case when f.status = 'pending' and f.requested_by <> auth.uid() then 0
    when f.status = 'accepted' then 1 else 2 end, lower(p.display_name);
$$;

create or replace function public.send_friend_request(p_player_id uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid();
  lo uuid;
  hi uuid;
  current_status text;
  current_requester uuid;
begin
  if uid is null or p_player_id is null or p_player_id = uid then raise exception 'Pemain tidak valid'; end if;
  if not exists (select 1 from public.profiles where id = p_player_id) then raise exception 'Pemain tidak ditemukan'; end if;
  lo := least(uid, p_player_id); hi := greatest(uid, p_player_id);
  insert into public.player_friends(user_low, user_high, status, requested_by)
    values (lo, hi, 'pending', uid) on conflict do nothing;
  select f.status, f.requested_by into current_status, current_requester
    from public.player_friends f where f.user_low = lo and f.user_high = hi;
  if current_status = 'pending' and current_requester <> uid then
    update public.player_friends set status = 'accepted', updated_at = now() where user_low = lo and user_high = hi;
    return 'accepted';
  end if;
  if current_status = 'accepted' then return 'accepted'; end if;
  return 'pending_sent';
end;
$$;

create or replace function public.answer_friend_request(p_player_id uuid, p_accept boolean)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := auth.uid(); lo uuid; hi uuid;
begin
  if uid is null or p_player_id is null or p_player_id = uid then return false; end if;
  lo := least(uid, p_player_id); hi := greatest(uid, p_player_id);
  if p_accept then
    update public.player_friends set status = 'accepted', updated_at = now()
      where user_low = lo and user_high = hi and status = 'pending' and requested_by = p_player_id;
    return found;
  end if;
  delete from public.player_friends where user_low = lo and user_high = hi and status = 'pending' and requested_by = p_player_id;
  return found;
end;
$$;

create or replace function public.remove_friend(p_player_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare uid uuid := auth.uid(); lo uuid; hi uuid;
begin
  if uid is null or p_player_id is null or p_player_id = uid then return false; end if;
  lo := least(uid, p_player_id); hi := greatest(uid, p_player_id);
  delete from public.player_friends where user_low = lo and user_high = hi and (user_low = uid or user_high = uid);
  return found;
end;
$$;

create or replace function public.send_friend_game_invite(p_player_id uuid, p_room_code text)
returns table (invite_id uuid, friend_id uuid, player_code text, display_name text, room_name text)
language plpgsql
security definer
set search_path = ''
as $$
declare uid uuid := auth.uid(); rn text; iid uuid;
begin
  if uid is null or p_player_id is null or p_player_id = uid then raise exception 'Pemain tidak valid'; end if;
  if not exists (select 1 from public.player_friends f where f.status = 'accepted' and f.user_low = least(uid, p_player_id) and f.user_high = greatest(uid, p_player_id)) then
    raise exception 'Undangan hanya bisa dikirim ke teman';
  end if;
  select r.room_name into rn from public.game_rooms r
    join public.game_room_members m on m.room_code = r.code and m.user_id = uid
    where r.code = upper(trim(p_room_code)) and r.phase = 'waiting' and r.expires_at > now();
  if rn is null then raise exception 'Meja tunggu tidak ditemukan. Coba lagi sesaat.'; end if;
  update public.player_game_invites set status = 'declined'
    where to_user = p_player_id and from_user = uid and room_code = upper(trim(p_room_code)) and status = 'pending';
  insert into public.player_game_invites(from_user, to_user, room_code, room_name)
    values (uid, p_player_id, upper(trim(p_room_code)), rn) returning id into iid;
  return query select iid, p.id, p.player_code, p.display_name, rn from public.profiles p where p.id = p_player_id;
end;
$$;

create or replace function public.get_my_game_invites()
returns table (invite_id uuid, from_user uuid, player_code text, display_name text, room_code text, room_name text, created_at timestamptz)
language sql
stable
security definer
set search_path = ''
as $$
  select i.id, p.id, p.player_code, p.display_name, i.room_code, i.room_name, i.created_at
  from public.player_game_invites i join public.profiles p on p.id = i.from_user
  where auth.uid() is not null and i.to_user = auth.uid() and i.status = 'pending' and i.expires_at > now()
  order by i.created_at desc limit 20;
$$;

create or replace function public.answer_friend_game_invite(p_invite_id uuid, p_accept boolean)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.player_game_invites set status = case when p_accept then 'accepted' else 'declined' end
    where id = p_invite_id and to_user = auth.uid() and status = 'pending' and expires_at > now();
  return found;
end;
$$;

revoke all on function public.get_public_leaderboard(text), public.search_public_players(text),
  public.get_public_player_stats(uuid), public.get_my_friends(), public.send_friend_request(uuid),
  public.answer_friend_request(uuid, boolean), public.remove_friend(uuid),
  public.send_friend_game_invite(uuid, text), public.get_my_game_invites(),
  public.answer_friend_game_invite(uuid, boolean) from public, anon;
grant execute on function public.get_public_leaderboard(text), public.search_public_players(text),
  public.get_public_player_stats(uuid), public.get_my_friends(), public.send_friend_request(uuid),
  public.answer_friend_request(uuid, boolean), public.remove_friend(uuid),
  public.send_friend_game_invite(uuid, text), public.get_my_game_invites(),
  public.answer_friend_game_invite(uuid, boolean) to authenticated;
