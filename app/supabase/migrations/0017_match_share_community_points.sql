-- Community points earned by sharing a completed match.
-- One claim per player per game, with a five-game daily cap in Bali time.
create table if not exists public.player_match_share_claims (
  user_id uuid not null references auth.users(id) on delete cascade,
  game_id text not null check (length(game_id) between 1 and 120),
  claim_day date not null,
  points_awarded integer not null default 2 check (points_awarded = 2),
  created_at timestamptz not null default now(),
  primary key (user_id, game_id)
);
create index if not exists player_match_share_claims_daily_idx
  on public.player_match_share_claims (user_id, claim_day);
alter table public.player_match_share_claims enable row level security;
revoke all on public.player_match_share_claims from public, anon, authenticated;

create or replace function public.claim_match_share_points(p_game_id text)
returns table (
  claimed boolean,
  points_awarded integer,
  total_points bigint,
  daily_claims integer,
  daily_limit integer,
  reason text
)
language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := auth.uid();
  v_day date := (now() at time zone 'Asia/Makassar')::date;
  v_total bigint;
  v_claims integer;
begin
  if v_user is null or coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) then
    raise exception 'Masuk dengan akun untuk mendapatkan Poin Komunitas.';
  end if;
  if p_game_id is null or length(trim(p_game_id)) not between 1 and 120 then
    raise exception 'ID pertandingan tidak valid.';
  end if;

  insert into public.player_rewards(user_id) values (v_user) on conflict (user_id) do nothing;
  -- Serialize claims for this player so simultaneous share taps cannot exceed the daily cap.
  select r.points into v_total
    from public.player_rewards r where r.user_id = v_user for update;

  if exists (
    select 1 from public.player_match_share_claims c
    where c.user_id = v_user and c.game_id = trim(p_game_id)
  ) then
    select count(*)::integer into v_claims from public.player_match_share_claims c
      where c.user_id = v_user and c.claim_day = v_day;
    return query select false, 0, v_total, v_claims, 5, 'already_claimed'::text;
    return;
  end if;

  select count(*)::integer into v_claims from public.player_match_share_claims c
    where c.user_id = v_user and c.claim_day = v_day;
  if v_claims >= 5 then
    return query select false, 0, v_total, v_claims, 5, 'daily_limit'::text;
    return;
  end if;

  insert into public.player_match_share_claims(user_id, game_id, claim_day, points_awarded)
    values (v_user, trim(p_game_id), v_day, 2);
  update public.player_rewards r set points = r.points + 2
    where r.user_id = v_user returning r.points into v_total;
  v_claims := v_claims + 1;
  return query select true, 2, v_total, v_claims, 5, null::text;
end;
$$;

revoke all on function public.claim_match_share_points(text) from public, anon;
grant execute on function public.claim_match_share_points(text) to authenticated;
