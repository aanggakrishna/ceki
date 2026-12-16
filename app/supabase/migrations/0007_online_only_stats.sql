-- Training against bots stays local. Profile statistics and community rankings count online matches only.
create or replace function public.get_public_player_by_code(p_code text)
returns table(player_id uuid,player_code text,display_name text,avatar_style text,avatar_seed text,friend_state text)
language sql stable security definer set search_path = '' as $$
  select p.id,p.player_code,p.display_name,p.avatar_style,p.avatar_seed,
    case when f.status='accepted' then 'friend' when f.status='pending' and f.requested_by=auth.uid() then 'pending_sent'
      when f.status='pending' then 'pending_received' else 'none' end
  from public.profiles p left join public.player_friends f
    on f.user_low=least(auth.uid(),p.id) and f.user_high=greatest(auth.uid(),p.id)
  where upper(p.player_code)=upper(left(trim(coalesce(p_code,'')),40)) limit 1;
$$;

create or replace function public.get_my_game_stats()
returns table(total bigint,wins bigint,losses bigint,nyapih bigint,ngandang bigint,ngambah bigint,online bigint,offline bigint)
language sql stable security invoker set search_path = '' as $$
  select count(*)::bigint,
    count(*) filter(where outcome in ('Ngandang','Ngambah'))::bigint,
    count(*) filter(where outcome='Kalah')::bigint,
    count(*) filter(where outcome='Nyapih')::bigint,
    count(*) filter(where outcome='Ngandang')::bigint,
    count(*) filter(where outcome='Ngambah')::bigint,
    count(*)::bigint, 0::bigint
  from public.game_history where user_id=auth.uid() and mode='online';
$$;

create or replace function public.get_public_leaderboard(p_period text default 'daily')
returns table(place bigint,player_id uuid,player_code text,display_name text,avatar_style text,avatar_seed text,matches bigint,wins bigint,draws bigint,friend_state text,requested_by_me boolean)
language sql stable security definer set search_path = '' as $$
  with bounds as (
    select case p_period when 'monthly' then date_trunc('month',now()) when 'yearly' then date_trunc('year',now()) else date_trunc('day',now()) end starts_at
  ), totals as (
    select h.user_id,count(*)::bigint matches,
      count(*) filter(where h.outcome in ('Ngandang','Ngambah'))::bigint wins,
      count(*) filter(where h.outcome='Nyapih')::bigint draws
    from public.game_history h,bounds b
    where h.mode='online' and h.played_at>=b.starts_at and h.played_at<case p_period
      when 'monthly' then b.starts_at+interval '1 month' when 'yearly' then b.starts_at+interval '1 year' else b.starts_at+interval '1 day' end
    group by h.user_id
  ), ranked as (
    select row_number() over(order by t.wins desc,t.matches desc,t.user_id) place,
      t.user_id player_id,p.player_code,p.display_name,p.avatar_style,p.avatar_seed,t.matches,t.wins,t.draws
    from totals t join public.profiles p on p.id=t.user_id
  )
  select r.place,r.player_id,r.player_code,r.display_name,r.avatar_style,r.avatar_seed,r.matches,r.wins,r.draws,
    case when f.status='accepted' then 'friend' when f.status='pending' and f.requested_by=auth.uid() then 'pending_sent'
      when f.status='pending' then 'pending_received' else 'none' end,coalesce(f.requested_by=auth.uid(),false)
  from ranked r left join public.player_friends f on f.user_low=least(auth.uid(),r.player_id) and f.user_high=greatest(auth.uid(),r.player_id)
  order by r.place limit 50;
$$;

create or replace function public.search_public_players(p_query text)
returns table(player_id uuid,player_code text,display_name text,avatar_style text,avatar_seed text,matches bigint,wins bigint,losses bigint,draws bigint,friend_state text,requested_by_me boolean)
language sql stable security definer set search_path = '' as $$
  with query_text as(select left(replace(replace(replace(trim(coalesce(p_query,'')),'%',''),'_',''),chr(92),''),60) q),
  matched as(
    select p.id,p.player_code,p.display_name,p.avatar_style,p.avatar_seed from public.profiles p,query_text q
    where auth.uid() is not null and p.id<>auth.uid() and char_length(q.q)>=2
      and (lower(p.player_code) like lower(q.q)||'%' or lower(p.display_name) like lower(q.q)||'%')
    order by case when lower(p.player_code) like lower(q.q)||'%' then 0 else 1 end,lower(p.display_name) limit 20
  )
  select m.id,m.player_code,m.display_name,m.avatar_style,m.avatar_seed,
    coalesce(s.matches,0)::bigint,coalesce(s.wins,0)::bigint,coalesce(s.losses,0)::bigint,coalesce(s.draws,0)::bigint,
    case when f.status='accepted' then 'friend' when f.status='pending' and f.requested_by=auth.uid() then 'pending_sent'
      when f.status='pending' then 'pending_received' else 'none' end,coalesce(f.requested_by=auth.uid(),false)
  from matched m
  left join lateral(
    select count(*)::bigint matches,count(*) filter(where h.outcome in ('Ngandang','Ngambah'))::bigint wins,
      count(*) filter(where h.outcome='Kalah')::bigint losses,count(*) filter(where h.outcome='Nyapih')::bigint draws
    from public.game_history h where h.user_id=m.id and h.mode='online'
  ) s on true
  left join public.player_friends f on f.user_low=least(auth.uid(),m.id) and f.user_high=greatest(auth.uid(),m.id);
$$;

create or replace function public.get_public_player_stats(p_player_id uuid)
returns table(player_id uuid,player_code text,display_name text,avatar_style text,avatar_seed text,matches bigint,wins bigint,losses bigint,draws bigint,ngandang bigint,ngambah bigint,online_matches bigint,offline_matches bigint,friend_state text)
language sql stable security definer set search_path = '' as $$
  select p.id,p.player_code,p.display_name,p.avatar_style,p.avatar_seed,count(h.id)::bigint,
    count(*) filter(where h.outcome in ('Ngandang','Ngambah'))::bigint,
    count(*) filter(where h.outcome='Kalah')::bigint,count(*) filter(where h.outcome='Nyapih')::bigint,
    count(*) filter(where h.outcome='Ngandang')::bigint,count(*) filter(where h.outcome='Ngambah')::bigint,
    count(h.id)::bigint,0::bigint,
    case when f.status='accepted' then 'friend' when f.status='pending' and f.requested_by=auth.uid() then 'pending_sent'
      when f.status='pending' then 'pending_received' else 'none' end
  from public.profiles p left join public.game_history h on h.user_id=p.id and h.mode='online'
  left join public.player_friends f on f.user_low=least(auth.uid(),p.id) and f.user_high=greatest(auth.uid(),p.id)
  where p.id=p_player_id
  group by p.id,p.player_code,p.display_name,p.avatar_style,p.avatar_seed,f.status,f.requested_by;
$$;

-- Daily challenges rely on stored finished online matches only.
create or replace function public.get_my_daily_challenges()
returns table(challenge_code text,title text,description text,target integer,progress integer,reward integer,completed boolean,claimed boolean)
language sql stable security definer set search_path = '' as $$
 with dayinfo as(select (now() at time zone 'Asia/Makassar')::date d),
 defs as(select * from(values
  ('play','Main satu pertandingan','Selesaikan satu pertandingan online.',1,10),
  ('win','Raih kemenangan','Menangkan satu pertandingan online.',1,15),
  ('online','Bermain online','Selesaikan pertandingan online.',1,12),
  ('mecari','Masuk posisi Mecari','Capai posisi Mecari dalam pertandingan.',1,12),
  ('nyaga','Masuk posisi Nyaga','Capai posisi Nyaga dalam pertandingan.',1,12)
 )v(code,title,description,target,reward)),
 chosen as(select d.* from defs d,dayinfo x where d.code=any(case(extract(day from x.d)::int-1)%6
  when 0 then array['play','mecari','online']::text[] when 1 then array['play','nyaga','win']::text[]
  when 2 then array['win','mecari','online']::text[] when 3 then array['win','nyaga','play']::text[]
  when 4 then array['play','win','online']::text[] else array['play','mecari','nyaga']::text[] end)),
 progress as(select d.code,d.title,d.description,d.target,d.reward,
  case d.code when 'play' then count(h.id) when 'win' then count(h.id) filter(where h.outcome in('Ngandang','Ngambah'))
   when 'online' then count(h.id) when 'mecari' then count(h.id) filter(where h.mecari_reached)
   when 'nyaga' then count(h.id) filter(where h.nyaga_reached) else 0 end::int value
  from chosen d cross join dayinfo x left join public.game_history h on h.user_id=auth.uid() and h.mode='online' and (h.played_at at time zone 'Asia/Makassar')::date=x.d
  group by d.code,d.title,d.description,d.target,d.reward)
 select p.code,p.title,p.description,p.target,least(p.value,p.target),p.reward,p.value>=p.target,
  exists(select 1 from public.player_daily_challenge_claims c,dayinfo x where c.user_id=auth.uid() and c.challenge_day=x.d and c.challenge_code=p.code)
 from progress p order by p.code;
$$;

revoke all on function public.get_public_player_by_code(text),public.get_my_game_stats(),public.get_public_leaderboard(text),public.search_public_players(text),public.get_public_player_stats(uuid) from public,anon;
grant execute on function public.get_public_player_by_code(text),public.get_public_player_stats(uuid) to anon,authenticated;
grant execute on function public.get_my_game_stats(),public.get_public_leaderboard(text),public.search_public_players(text) to authenticated;
