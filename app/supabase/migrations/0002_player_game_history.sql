-- Per-player match history. Private game state and card hands are never stored here.
create table if not exists public.game_history (
  id bigint generated always as identity primary key,
  user_id uuid not null references auth.users(id) on delete cascade,
  game_key text not null,
  mode text not null check (mode in ('online', 'offline')),
  room_code text,
  outcome text not null check (outcome in ('Ngandang', 'Ngambah', 'Kalah', 'Nyapih')),
  opponent_count smallint not null default 0 check (opponent_count between 0 and 4),
  opponents text[] not null default '{}',
  played_at timestamptz not null default now(),
  unique (user_id, game_key)
);

create index if not exists game_history_user_played_idx
  on public.game_history (user_id, played_at desc);

alter table public.game_history enable row level security;
revoke all on public.game_history from anon, authenticated;
grant select, insert on public.game_history to authenticated;
grant usage, select on sequence public.game_history_id_seq to authenticated;

drop policy if exists "Players can read own game history" on public.game_history;
create policy "Players can read own game history" on public.game_history
  for select to authenticated using (user_id = (select auth.uid()));
drop policy if exists "Players can insert own game history" on public.game_history;
create policy "Players can insert own game history" on public.game_history
  for insert to authenticated with check (user_id = (select auth.uid()));

revoke all on public.game_history from public;

create or replace function public.get_my_game_stats()
returns table (
  total bigint,
  wins bigint,
  losses bigint,
  nyapih bigint,
  ngandang bigint,
  ngambah bigint,
  online bigint,
  offline bigint
)
language sql stable security invoker set search_path = ''
as $$
  select
    count(*)::bigint,
    count(*) filter (where outcome in ('Ngandang', 'Ngambah'))::bigint,
    count(*) filter (where outcome = 'Kalah')::bigint,
    count(*) filter (where outcome = 'Nyapih')::bigint,
    count(*) filter (where outcome = 'Ngandang')::bigint,
    count(*) filter (where outcome = 'Ngambah')::bigint,
    count(*) filter (where mode = 'online')::bigint,
    count(*) filter (where mode = 'offline')::bigint
  from public.game_history
  where user_id = (select auth.uid());
$$;
revoke all on function public.get_my_game_stats() from public, anon;
grant execute on function public.get_my_game_stats() to authenticated;
