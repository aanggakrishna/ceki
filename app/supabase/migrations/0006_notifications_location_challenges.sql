-- Lightweight opt-in location, in-app notifications, and deterministic daily challenges.
alter table public.profiles
  add column if not exists location_region text,
  add column if not exists location_lat numeric(3,1),
  add column if not exists location_lng numeric(4,1);

alter table public.game_history
  add column if not exists mecari_reached boolean not null default false,
  add column if not exists nyaga_reached boolean not null default false;

create or replace function public.coarsen_profile_location() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.location_lat is not null then new.location_lat := round(new.location_lat::numeric, 1); end if;
  if new.location_lng is not null then new.location_lng := round(new.location_lng::numeric, 1); end if;
  if new.location_lat is null or new.location_lng is null then
    new.location_lat := null; new.location_lng := null;
  end if;
  return new;
end $$;
drop trigger if exists profiles_coarsen_location on public.profiles;
create trigger profiles_coarsen_location before insert or update of location_lat,location_lng on public.profiles
for each row execute function public.coarsen_profile_location();

create table if not exists public.player_notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('friend_request','game_invite','friend_accepted')),
  title text not null,
  body text not null,
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  read_at timestamptz
);
create index if not exists player_notifications_user_created_idx on public.player_notifications(user_id, created_at desc);
create index if not exists player_notifications_unread_idx on public.player_notifications(user_id) where read_at is null;
alter table public.player_notifications enable row level security;
revoke all on public.player_notifications from public, anon, authenticated;

create or replace function public.notify_friend_request() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_name text;
begin
  if new.status = 'pending' then
    select display_name into v_name from public.profiles where id = new.requested_by;
    insert into public.player_notifications(user_id, kind, title, body, payload)
      values (case when new.user_low = new.requested_by then new.user_high else new.user_low end,
        'friend_request', 'Permintaan teman', coalesce(v_name, 'Pemain') || ' ingin berteman denganmu.', jsonb_build_object('player_id', new.requested_by));
  end if;
  return new;
end $$;
drop trigger if exists player_friend_request_notification on public.player_friends;
create trigger player_friend_request_notification after insert on public.player_friends for each row execute function public.notify_friend_request();

create or replace function public.notify_game_invite() returns trigger
language plpgsql security definer set search_path = '' as $$
declare v_name text;
begin
  select display_name into v_name from public.profiles where id = new.from_user;
  insert into public.player_notifications(user_id, kind, title, body, payload)
    values (new.to_user, 'game_invite', 'Undangan bermain', coalesce(v_name, 'Teman') || ' mengundangmu ke meja ' || new.room_code || '.', jsonb_build_object('room_code', new.room_code, 'room_name', new.room_name));
  return new;
end $$;
drop trigger if exists player_game_invite_notification on public.player_game_invites;
create trigger player_game_invite_notification after insert on public.player_game_invites for each row execute function public.notify_game_invite();

create or replace function public.get_my_notifications()
returns table(id uuid, kind text, title text, body text, payload jsonb, created_at timestamptz, read_at timestamptz, unread_count bigint)
language sql stable security definer set search_path = '' as $$
  with mine as (select n.* from public.player_notifications n where n.user_id = auth.uid() order by n.created_at desc limit 40)
  select m.id,m.kind,m.title,m.body,m.payload,m.created_at,m.read_at,
    (select count(*) from public.player_notifications n where n.user_id = auth.uid() and n.read_at is null)::bigint
  from mine m order by m.created_at desc;
$$;
create or replace function public.mark_notification_read(p_id uuid) returns boolean
language plpgsql security definer set search_path = '' as $$
declare v_count integer;
begin
 update public.player_notifications set read_at = coalesce(read_at, now()) where id=p_id and user_id=auth.uid();
 get diagnostics v_count = row_count; return v_count > 0;
end $$;
create or replace function public.mark_all_notifications_read() returns integer
language plpgsql security definer set search_path = '' as $$
declare v_count integer;
begin
 update public.player_notifications set read_at=now() where user_id=auth.uid() and read_at is null;
 get diagnostics v_count = row_count; return v_count;
end $$;

-- Coarse coordinates are rounded by the client to a 0.1 degree grid. They are never returned.
create or replace function public.search_community_players(p_region text default null, p_nearby boolean default false)
returns table(player_id uuid, player_code text, display_name text, avatar_style text, avatar_seed text, location_region text, distance_band text, matches bigint, wins bigint, friend_state text)
language sql stable security definer set search_path = '' as $$
  with me as (select p.location_lat::float8 lat,p.location_lng::float8 lng from public.profiles p where p.id=auth.uid()),
  candidates as (
   select p.id,p.player_code,p.display_name,p.avatar_style,p.avatar_seed,p.location_region,
     case when p_nearby and me.lat is not null and p.location_lat is not null then
       round((sqrt(power((p.location_lat::float8-me.lat)*111,2)+power((p.location_lng::float8-me.lng)*78,2))/10)::numeric)*10 end as km
   from public.profiles p cross join me
   where auth.uid() is not null and p.id<>auth.uid() and p.location_region is not null
     and (nullif(trim(p_region),'') is null or lower(p.location_region)=lower(trim(p_region)))
     and (not p_nearby or (me.lat is not null and p.location_lat between me.lat-1 and me.lat+1 and p.location_lng between me.lng-1 and me.lng+1))
   order by case when p_nearby then sqrt(power((p.location_lat::float8-me.lat)*111,2)+power((p.location_lng::float8-me.lng)*78,2)) else 0 end, lower(p.display_name) limit 30
  )
  select c.id,c.player_code,c.display_name,c.avatar_style,c.avatar_seed,c.location_region,
    case when c.km is null then null when c.km < 10 then 'Area sekitar' else 'Sekitar '||c.km::int||' km' end,
    coalesce(h.matches,0)::bigint,coalesce(h.wins,0)::bigint,
    case when f.status='accepted' then 'friend' when f.status='pending' and f.requested_by=auth.uid() then 'pending_sent' when f.status='pending' then 'pending_received' else 'none' end
  from candidates c left join lateral (select count(*)::bigint matches,count(*) filter(where outcome in ('Ngandang','Ngambah'))::bigint wins from public.game_history where user_id=c.id) h on true
  left join public.player_friends f on f.user_low=least(auth.uid(),c.id) and f.user_high=greatest(auth.uid(),c.id)
  order by case when p_nearby then c.km end nulls last, lower(c.display_name);
$$;

create table if not exists public.player_daily_challenge_claims(
 user_id uuid not null references auth.users(id) on delete cascade,
 challenge_day date not null,
 challenge_code text not null,
 points_awarded integer not null check(points_awarded>0),
 created_at timestamptz not null default now(),
 primary key(user_id,challenge_day,challenge_code)
);
alter table public.player_daily_challenge_claims enable row level security;
revoke all on public.player_daily_challenge_claims from public,anon,authenticated;

create or replace function public.get_my_daily_challenges()
returns table(challenge_code text,title text,description text,target integer,progress integer,reward integer,completed boolean,claimed boolean)
language sql stable security definer set search_path = '' as $$
 with dayinfo as (select (now() at time zone 'Asia/Makassar')::date d),
 defs as (
  select * from (values
   ('play','Main satu pertandingan','Selesaikan satu pertandingan.',1,10),
   ('win','Raih kemenangan','Menangkan satu pertandingan.',1,15),
   ('online','Bermain online','Selesaikan pertandingan online.',1,12),
   ('offline','Latihan lawan bot','Selesaikan pertandingan lawan bot.',1,10),
   ('mecari','Masuk posisi Mecari','Capai posisi Mecari dalam pertandingan.',1,12),
   ('nyaga','Masuk posisi Nyaga','Capai posisi Nyaga dalam pertandingan.',1,12)
  ) v(code,title,description,target,reward)
 ),
 chosen as (
  select d.* from defs d,dayinfo x where d.code = any(case (extract(day from x.d)::int-1)%6
   when 0 then array['play','mecari','online']::text[]
   when 1 then array['play','nyaga','offline']::text[]
   when 2 then array['win','mecari','offline']::text[]
   when 3 then array['win','nyaga','online']::text[]
   when 4 then array['play','win','offline']::text[]
   else array['play','mecari','nyaga']::text[] end)
 ), progress as (
  select d.code,d.title,d.description,d.target,d.reward,
   case d.code when 'play' then count(h.id)
    when 'win' then count(h.id) filter(where h.outcome in ('Ngandang','Ngambah'))
    when 'online' then count(h.id) filter(where h.mode='online')
    when 'offline' then count(h.id) filter(where h.mode='offline')
    when 'mecari' then count(h.id) filter(where h.mecari_reached)
    when 'nyaga' then count(h.id) filter(where h.nyaga_reached) else 0 end::int as value
  from chosen d cross join dayinfo x left join public.game_history h on h.user_id=auth.uid() and (h.played_at at time zone 'Asia/Makassar')::date=x.d
  group by d.code,d.title,d.description,d.target,d.reward
 )
 select p.code,p.title,p.description,p.target,least(p.value,p.target),p.reward,p.value>=p.target,
  exists(select 1 from public.player_daily_challenge_claims c,dayinfo x where c.user_id=auth.uid() and c.challenge_day=x.d and c.challenge_code=p.code)
 from progress p order by p.code;
$$;
create or replace function public.claim_daily_challenge(p_code text)
returns table(claimed boolean, points_awarded integer, total_points bigint)
language plpgsql security definer set search_path = '' as $$
declare v_user uuid:=auth.uid(); v_day date:=(now() at time zone 'Asia/Makassar')::date; v_reward integer; v_completed boolean; v_total bigint;
begin
 if v_user is null then raise exception 'Masuk untuk mengambil tantangan harian.'; end if;
 select c.reward,c.completed into v_reward,v_completed from public.get_my_daily_challenges() c where c.challenge_code=p_code;
 if not coalesce(v_completed,false) then raise exception 'Tantangan belum selesai.'; end if;
 insert into public.player_daily_challenge_claims(user_id,challenge_day,challenge_code,points_awarded) values(v_user,v_day,p_code,v_reward) on conflict do nothing;
 if not found then return query select false,0,(select points from public.player_rewards where user_id=v_user); return; end if;
 insert into public.player_rewards(user_id,points) values(v_user,v_reward) on conflict(user_id) do update set points=public.player_rewards.points+excluded.points returning points into v_total;
 return query select true,v_reward,v_total;
end $$;

revoke all on function public.notify_friend_request(),public.notify_game_invite() from public,anon,authenticated;
revoke all on function public.get_my_notifications(),public.mark_notification_read(uuid),public.mark_all_notifications_read(),public.search_community_players(text,boolean),public.get_my_daily_challenges(),public.claim_daily_challenge(text) from public,anon;
grant execute on function public.get_my_notifications(),public.mark_notification_read(uuid),public.mark_all_notifications_read(),public.search_community_players(text,boolean),public.get_my_daily_challenges(),public.claim_daily_challenge(text) to authenticated;
