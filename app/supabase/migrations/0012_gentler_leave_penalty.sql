-- Leaving a game now costs 1 Poin Rank instead of 8.
-- A player only counts as having left after being disconnected for 2 minutes
-- in total during the game; the game server measures this and sends
-- "connected": false for those players. Everything else in record_online_match
-- is unchanged from 0011.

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

    -- The server sends connected = false only after 2 minutes offline in total
    -- during the game (CEKI_LEAVE_PENALTY_AFTER_MS), so short signal drops are free.
    if not p.connected then
      v_delta := v_delta - 1;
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

revoke all on function public.record_online_match(uuid, text, text, text, jsonb) from public, anon, authenticated;
grant execute on function public.record_online_match(uuid, text, text, text, jsonb) to service_role;
