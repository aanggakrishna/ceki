-- Durable Ceki identity, room snapshots and game history.
-- Room snapshots contain private hands and are intentionally server-only.

create extension if not exists pgcrypto;

create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null default 'Pemain' check (char_length(display_name) between 1 and 20),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create or replace function public.handle_new_user()
returns trigger
language plpgsql
security definer set search_path = ''
as $$
begin
  insert into public.profiles (id, display_name)
  values (new.id, coalesce(nullif(new.raw_user_meta_data ->> 'display_name', ''), 'Pemain'))
  on conflict (id) do nothing;
  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute procedure public.handle_new_user();

create table if not exists public.game_rooms (
  code text primary key check (code ~ '^[A-Z0-9]{4}$'),
  owner_id uuid not null references auth.users(id),
  room_name text not null,
  visibility text not null check (visibility in ('public', 'private')),
  phase text not null,
  max_players smallint not null check (max_players between 2 and 5),
  state jsonb not null,
  revision bigint not null default 0,
  rematch_room_code text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '24 hours')
);

create index if not exists game_rooms_lobby_idx
  on public.game_rooms (visibility, phase, updated_at desc);
create index if not exists game_rooms_expiry_idx
  on public.game_rooms (expires_at);

create table if not exists public.game_room_members (
  room_code text not null references public.game_rooms(code) on delete cascade,
  user_id uuid references auth.users(id) on delete cascade,
  seat smallint not null check (seat between 0 and 4),
  display_name text not null,
  player_kind text not null check (player_kind in ('human', 'bot')),
  joined_at timestamptz not null default now(),
  primary key (room_code, seat)
);
create unique index if not exists game_room_members_user_idx
  on public.game_room_members (room_code, user_id) where user_id is not null;

create table if not exists public.game_events (
  id bigint generated always as identity primary key,
  room_code text not null references public.game_rooms(code) on delete cascade,
  revision bigint not null,
  actor_id uuid references auth.users(id) on delete set null,
  event_type text not null,
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  unique (room_code, revision)
);
create index if not exists game_events_room_idx
  on public.game_events (room_code, revision desc);

create table if not exists public.card_catalog (
  id boolean primary key default true check (id),
  names jsonb not null,
  revision bigint not null default 0,
  updated_at timestamptz not null default now()
);

create table if not exists public.game_daily_stats (
  day date not null,
  metric text not null,
  total bigint not null default 0,
  unique_users bigint not null default 0,
  primary key (day, metric)
);
create table if not exists public.game_counters (
  key text primary key check (key in ('rooms', 'online', 'offline', 'finished')),
  total bigint not null default 0
);
create table if not exists public.game_players (
  player_hash text primary key,
  first_seen_at timestamptz not null default now()
);

-- All room/state mutations go through the authoritative Node.js game server.
-- In particular, clients must never be able to read the jsonb game snapshot,
-- because it contains every player's private hand.
alter table public.profiles enable row level security;
alter table public.game_rooms enable row level security;
alter table public.game_room_members enable row level security;
alter table public.game_events enable row level security;
alter table public.card_catalog enable row level security;
alter table public.game_daily_stats enable row level security;
alter table public.game_counters enable row level security;
alter table public.game_players enable row level security;

drop policy if exists "Players can read own profile" on public.profiles;
create policy "Players can read own profile" on public.profiles
  for select to authenticated using (id = (select auth.uid()));
drop policy if exists "Players can update own profile" on public.profiles;
create policy "Players can update own profile" on public.profiles
  for update to authenticated using (id = (select auth.uid()))
  with check (id = (select auth.uid()));

-- No client-facing policies are created for room snapshots, membership,
-- event history, analytics, or the admin-managed card catalog.

revoke all on public.game_rooms, public.game_room_members, public.game_events,
  public.card_catalog, public.game_daily_stats, public.game_counters,
  public.game_players from anon, authenticated;
grant select, update on public.profiles to authenticated;

-- Keep updated_at accurate for profile and room records.
create or replace function public.set_updated_at()
returns trigger language plpgsql set search_path = '' as $$
begin
  new.updated_at = now();
  return new;
end;
$$;
drop trigger if exists profiles_updated_at on public.profiles;
create trigger profiles_updated_at before update on public.profiles
  for each row execute procedure public.set_updated_at();

-- Atomic room checkpoint used by the game server after every state change.
create or replace function public.save_game_room(
  p_code text,
  p_owner_id uuid,
  p_room_name text,
  p_visibility text,
  p_phase text,
  p_max_players smallint,
  p_state jsonb,
  p_rematch_room_code text,
  p_members jsonb
)
returns bigint
language plpgsql
security definer set search_path = ''
as $$
declare
  saved_revision bigint;
begin
  insert into public.game_rooms
    (code, owner_id, room_name, visibility, phase, max_players, state, rematch_room_code, expires_at)
  values
    (p_code, p_owner_id, p_room_name, p_visibility, p_phase, p_max_players, p_state,
     p_rematch_room_code, now() + interval '24 hours')
  on conflict (code) do update set
    owner_id = excluded.owner_id,
    room_name = excluded.room_name,
    visibility = excluded.visibility,
    phase = excluded.phase,
    max_players = excluded.max_players,
    state = excluded.state,
    rematch_room_code = excluded.rematch_room_code,
    revision = public.game_rooms.revision + 1,
    updated_at = now(),
    expires_at = now() + interval '24 hours'
  returning revision into saved_revision;

  delete from public.game_room_members where room_code = p_code;
  insert into public.game_room_members (room_code, user_id, seat, display_name, player_kind)
  select p_code, m.user_id, m.seat, m.display_name, m.player_kind
  from jsonb_to_recordset(coalesce(p_members, '[]'::jsonb)) as m(
    user_id uuid, seat smallint, display_name text, player_kind text
  );

  return saved_revision;
end;
$$;

create or replace function public.delete_game_room(p_code text)
returns void
language sql
security definer set search_path = ''
as $$
  delete from public.game_rooms where code = p_code;
$$;

revoke all on function public.save_game_room(text, uuid, text, text, text, smallint, jsonb, text, jsonb) from public, anon, authenticated;
revoke all on function public.delete_game_room(text) from public, anon, authenticated;
grant execute on function public.save_game_room(text, uuid, text, text, text, smallint, jsonb, text, jsonb) to service_role;
grant execute on function public.delete_game_room(text) to service_role;

create or replace function public.record_game_stat(p_metric text, p_player_hashes text[] default '{}')
returns void
language plpgsql
security definer set search_path = ''
as $$
begin
  insert into public.game_counters (key, total) values (p_metric, 1)
  on conflict (key) do update set total = public.game_counters.total + 1;
  insert into public.game_players (player_hash)
    select distinct value from unnest(coalesce(p_player_hashes, '{}')) as value
    where value ~ '^[a-f0-9]{64}$'
  on conflict (player_hash) do nothing;
end;
$$;
revoke all on function public.record_game_stat(text, text[]) from public, anon, authenticated;
grant execute on function public.record_game_stat(text, text[]) to service_role;
