-- Daily chest awards and match-share rewards use the same spendable wallet as the Store.
create or replace function public.claim_daily_checkin()
returns table (claimed boolean, points_awarded integer, current_streak integer, total_points bigint)
language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := auth.uid();
  v_today date := (now() at time zone 'Asia/Makassar')::date;
  v_last_day date;
  v_streak integer;
  v_award integer;
  v_total bigint;
begin
  if v_user is null then raise exception 'Masuk untuk mengambil hadiah harian.'; end if;
  if coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) then
    raise exception 'Hubungkan akun agar hadiah harian tersimpan.';
  end if;
  insert into public.player_rewards (user_id) values (v_user) on conflict (user_id) do nothing;
  select pr.last_claim_day into v_last_day
    from public.player_rewards pr where pr.user_id = v_user for update;
  if v_last_day = v_today then
    return query select false, 0,
      (select pr.current_streak from public.player_rewards pr where pr.user_id = v_user),
      coalesce((select w.coins from public.player_wallet w where w.user_id = v_user), 0)::bigint;
    return;
  end if;

  v_streak := case when v_last_day = v_today - 1
    then (select pr.current_streak + 1 from public.player_rewards pr where pr.user_id = v_user)
    else 1 end;
  -- Random daily chest reward from 1–10, plus a 10-coin milestone every 7 consecutive days.
  v_award := floor(random() * 10)::integer + 1 + case when v_streak % 7 = 0 then 10 else 0 end;
  insert into public.player_daily_checkins (user_id, checkin_day, streak, points_awarded)
    values (v_user, v_today, v_streak, v_award);
  update public.player_rewards pr
    set current_streak = v_streak, best_streak = greatest(pr.best_streak, v_streak), last_claim_day = v_today
    where pr.user_id = v_user;
  v_total := public.ceki_credit_coins(v_user, v_award, 'checkin', v_today::text);
  if v_total is null then v_total := (select w.coins from public.player_wallet w where w.user_id = v_user); end if;
  return query select true, v_award, v_streak, v_total;
end;
$$;

create or replace function public.claim_match_share_points(p_game_id text)
returns table (claimed boolean, points_awarded integer, total_points bigint, daily_claims integer, daily_limit integer, reason text)
language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := auth.uid();
  v_day date := (now() at time zone 'Asia/Makassar')::date;
  v_claims integer;
  v_total bigint;
begin
  if v_user is null then raise exception 'Masuk untuk mendapat bonus berbagi.'; end if;
  if coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) then raise exception 'Hubungkan akun untuk mendapat bonus berbagi.'; end if;
  if nullif(trim(p_game_id), '') is null then raise exception 'ID pertandingan tidak tersedia.'; end if;
  insert into public.player_rewards(user_id) values (v_user) on conflict (user_id) do nothing;
  perform 1 from public.player_rewards r where r.user_id = v_user for update;
  select count(*)::integer into v_claims from public.player_match_share_claims c
    where c.user_id = v_user and c.claim_day = v_day;
  if exists (select 1 from public.player_match_share_claims c where c.user_id = v_user and c.game_id = trim(p_game_id)) then
    return query select false, 0, coalesce((select w.coins from public.player_wallet w where w.user_id = v_user), 0)::bigint, v_claims, 5, 'already_claimed';
    return;
  end if;
  if v_claims >= 5 then
    return query select false, 0, coalesce((select w.coins from public.player_wallet w where w.user_id = v_user), 0)::bigint, v_claims, 5, 'daily_limit';
    return;
  end if;
  insert into public.player_match_share_claims(user_id, game_id, claim_day, points_awarded)
    values (v_user, trim(p_game_id), v_day, 2);
  v_total := public.ceki_credit_coins(v_user, 2, 'community_share', trim(p_game_id));
  if v_total is null then v_total := (select w.coins from public.player_wallet w where w.user_id = v_user); end if;
  return query select true, 2, v_total, v_claims + 1, 5, null::text;
end;
$$;

revoke all on function public.claim_daily_checkin(), public.claim_match_share_points(text) from public, anon;
grant execute on function public.claim_daily_checkin(), public.claim_match_share_points(text) to authenticated;
