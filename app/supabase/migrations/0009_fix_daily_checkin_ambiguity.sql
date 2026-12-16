-- Qualify player_rewards columns that share names with the function's OUT fields.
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

  insert into public.player_rewards (user_id)
    values (v_user) on conflict (user_id) do nothing;

  select pr.last_claim_day, pr.points
    into v_last_day, v_total
    from public.player_rewards pr
    where pr.user_id = v_user
    for update;

  if v_last_day = v_today then
    return query
      select false, 0,
        (select pr.current_streak from public.player_rewards pr where pr.user_id = v_user),
        v_total;
    return;
  end if;

  v_streak := case
    when v_last_day = v_today - 1
      then (select pr.current_streak + 1 from public.player_rewards pr where pr.user_id = v_user)
    else 1
  end;
  v_award := 10 + case
    when v_streak % 7 = 0 then 25
    when v_streak % 3 = 0 then 10
    else 0
  end;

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
