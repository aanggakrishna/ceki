-- Sounds: an optional sound for each table action, and a soundboard ("Suara")
-- next to the emoji button. Audio files are uploaded in /admin and saved on the
-- game server's disk (/storage/…), like store images. Seed sounds ship with the
-- app under /sounds/….

-- ── Table actions can play a sound ───────────────────────────
alter table public.table_actions
  add column if not exists sound_path text check (sound_path is null or char_length(sound_path) <= 300);

update public.table_actions set sound_path = '/sounds/gemuruh.mp3' where code = 'shake' and sound_path is null;
update public.table_actions set sound_path = '/sounds/ting.mp3' where code = 'coffee' and sound_path is null;
update public.table_actions set sound_path = '/sounds/tepuk.mp3' where code = 'tepuk' and sound_path is null;
update public.table_actions set sound_path = '/sounds/gong.mp3' where code = 'gamelan' and sound_path is null;

-- ── Soundboard master data ───────────────────────────────────
create table if not exists public.table_sounds (
  code text primary key check (code ~ '^[a-z0-9-]{2,30}$'),
  name text not null check (char_length(name) between 2 and 30),
  sound_path text not null check (char_length(sound_path) between 2 and 300),
  -- Optional emoji shown on the button.
  emoji text check (emoji is null or char_length(emoji) between 1 and 16),
  is_active boolean not null default true,
  sort_order integer not null default 0,
  updated_at timestamptz not null default now()
);
alter table public.table_sounds enable row level security;
revoke all on public.table_sounds from public, anon, authenticated;

insert into public.table_sounds (code, name, sound_path, emoji, is_active, sort_order) values
  ('gong', 'Gong', '/sounds/gong.mp3', '🔔', true, 1),
  ('kulkul', 'Kulkul', '/sounds/kulkul.mp3', '🪵', true, 2),
  ('tepuk', 'Tepuk tangan', '/sounds/tepuk.mp3', '👏', true, 3),
  ('ting', 'Ting!', '/sounds/ting.mp3', '✨', true, 4),
  ('tadaa', 'Tadaa', '/sounds/tadaa.mp3', '🎉', true, 5),
  ('gemuruh', 'Gemuruh', '/sounds/gemuruh.mp3', '🌩️', false, 6)
on conflict (code) do nothing;

-- ── Settings ─────────────────────────────────────────────────
insert into public.app_setting_groups (key, label, description, sort_order) values
  ('sound', 'Suara', 'Tombol suara di meja dan suara aksi meja.', 5)
on conflict (key) do update set label = excluded.label, description = excluded.description;
update public.app_setting_groups set sort_order = 6 where key = 'bot';
update public.app_setting_groups set sort_order = 7 where key = 'store';

insert into public.app_settings (key, group_key, label, description, value_type, value, default_value, min_value, max_value, unit, sort_order) values
  ('sounds_enabled', 'sound', 'Tombol suara aktif', 'Matikan untuk menyembunyikan tombol suara di semua meja.', 'bool', 'true', 'true', null, null, null, 1),
  ('sound_cooldown_sec', 'sound', 'Jeda antarsuara', 'Berlaku untuk satu meja, seperti jeda aksi meja.', 'int', '8', '8', 1, 600, 'detik', 2),
  ('sound_volume_percent', 'sound', 'Volume suara', 'Volume pemutaran di perangkat pemain.', 'int', '80', '80', 5, 100, '%', 3),
  ('sound_max_duration_sec', 'sound', 'Durasi maksimal file suara', 'Dicek saat admin mengunggah.', 'int', '6', '6', 1, 30, 'detik', 4),
  ('action_sounds_enabled', 'sound', 'Aksi meja memutar suara', 'Suara yang dipasang di Master Data → Aksi Meja.', 'bool', 'true', 'true', null, null, null, 5)
on conflict (key) do update set group_key = excluded.group_key, label = excluded.label, description = excluded.description,
  value_type = excluded.value_type, default_value = excluded.default_value, min_value = excluded.min_value,
  max_value = excluded.max_value, unit = excluded.unit, sort_order = excluded.sort_order;

-- ── Reads ────────────────────────────────────────────────────
drop function if exists public.get_table_actions();
create function public.get_table_actions()
returns table (code text, title text, line text, icon text, effect text, sound_path text)
language sql stable security definer set search_path = '' as $$
  select a.code, a.title, a.line, a.icon, a.effect, a.sound_path from public.table_actions a
  where a.is_active order by a.sort_order, a.code;
$$;

create or replace function public.get_table_sounds()
returns table (code text, name text, sound_path text, emoji text)
language sql stable security definer set search_path = '' as $$
  select s.code, s.name, s.sound_path, s.emoji from public.table_sounds s
  where s.is_active order by s.sort_order, s.name;
$$;

-- ── Admin ────────────────────────────────────────────────────
drop function if exists public.admin_list_table_actions();
create function public.admin_list_table_actions()
returns table (code text, title text, line text, icon text, effect text, sound_path text, is_active boolean, sort_order integer, updated_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.ceki_assert_admin();
  return query select a.code, a.title, a.line, a.icon, a.effect, a.sound_path, a.is_active, a.sort_order, a.updated_at
    from public.table_actions a order by a.sort_order, a.code;
end $$;

-- p: { old_code?, code, title, line, icon, effect, sound_path, is_active, sort_order }
create or replace function public.admin_save_table_action(p jsonb)
returns text language plpgsql security definer set search_path = '' as $$
declare v_old text := nullif(p ->> 'old_code', ''); v_code text := lower(trim(p ->> 'code'));
begin
  perform public.ceki_assert_admin();
  if v_old is null then
    insert into public.table_actions (code, title, line, icon, effect, sound_path, is_active, sort_order)
    values (v_code, trim(p ->> 'title'), trim(p ->> 'line'), p ->> 'icon', coalesce(nullif(p ->> 'effect', ''), 'none'),
      nullif(trim(p ->> 'sound_path'), ''), coalesce((p ->> 'is_active')::boolean, true), coalesce((p ->> 'sort_order')::integer, 0));
  else
    update public.table_actions a set code = v_code, title = trim(p ->> 'title'), line = trim(p ->> 'line'), icon = p ->> 'icon',
      effect = coalesce(nullif(p ->> 'effect', ''), 'none'), sound_path = nullif(trim(p ->> 'sound_path'), ''),
      is_active = coalesce((p ->> 'is_active')::boolean, true), sort_order = coalesce((p ->> 'sort_order')::integer, 0), updated_at = now()
    where a.code = v_old;
    if not found then raise exception 'Aksi tidak ditemukan.'; end if;
  end if;
  return v_code;
end $$;

create or replace function public.admin_list_table_sounds()
returns table (code text, name text, sound_path text, emoji text, is_active boolean, sort_order integer, updated_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.ceki_assert_admin();
  return query select s.code, s.name, s.sound_path, s.emoji, s.is_active, s.sort_order, s.updated_at
    from public.table_sounds s order by s.sort_order, s.name;
end $$;

-- p: { old_code?, code, name, sound_path, emoji, is_active, sort_order }
create or replace function public.admin_save_table_sound(p jsonb)
returns text language plpgsql security definer set search_path = '' as $$
declare v_old text := nullif(p ->> 'old_code', ''); v_code text := lower(trim(p ->> 'code'));
begin
  perform public.ceki_assert_admin();
  if nullif(trim(p ->> 'sound_path'), '') is null then raise exception 'Unggah file suara dulu.'; end if;
  if v_old is null then
    insert into public.table_sounds (code, name, sound_path, emoji, is_active, sort_order)
    values (v_code, trim(p ->> 'name'), trim(p ->> 'sound_path'), nullif(trim(p ->> 'emoji'), ''),
      coalesce((p ->> 'is_active')::boolean, true), coalesce((p ->> 'sort_order')::integer, 0));
  else
    update public.table_sounds s set code = v_code, name = trim(p ->> 'name'), sound_path = trim(p ->> 'sound_path'),
      emoji = nullif(trim(p ->> 'emoji'), ''), is_active = coalesce((p ->> 'is_active')::boolean, true),
      sort_order = coalesce((p ->> 'sort_order')::integer, 0), updated_at = now()
    where s.code = v_old;
    if not found then raise exception 'Suara tidak ditemukan.'; end if;
  end if;
  return v_code;
end $$;

create or replace function public.admin_delete_table_sound(p_code text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform public.ceki_assert_admin();
  delete from public.table_sounds s where s.code = p_code;
end $$;

revoke all on function public.get_table_actions(), public.get_table_sounds(), public.admin_list_table_actions(),
  public.admin_save_table_action(jsonb), public.admin_list_table_sounds(), public.admin_save_table_sound(jsonb),
  public.admin_delete_table_sound(text)
from public, anon, authenticated;
grant execute on function public.get_table_actions(), public.get_table_sounds() to anon, authenticated;
grant execute on function public.admin_list_table_actions(), public.admin_save_table_action(jsonb), public.admin_list_table_sounds(),
  public.admin_save_table_sound(jsonb), public.admin_delete_table_sound(text)
to authenticated;
