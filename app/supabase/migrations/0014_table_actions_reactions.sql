-- Master data for the in-game "Aksi" menu (table actions) and the emoji reactions.
-- Admins choose which ones are offered, their order and text in /admin → Master Data.
-- The game server reloads both lists every minute and only accepts active entries.

-- ── Table actions ────────────────────────────────────────────
-- icon: one of the app's icon names (client/src/lib/tableActions.tsx).
-- effect: animation on the table — none, shake (table shakes), smoke, ants.
create table if not exists public.table_actions (
  code text primary key check (code ~ '^[a-z0-9-]{2,30}$'),
  title text not null check (char_length(title) between 2 and 30),
  line text not null check (char_length(line) between 2 and 80),
  icon text not null check (icon in ('shake', 'coffee', 'cigarette', 'bowl', 'run', 'beer', 'wine', 'cookie', 'cake',
    'pizza', 'burger', 'icecream', 'heart', 'clap', 'wave', 'music', 'fire', 'lightning', 'moon', 'sun', 'bell',
    'gift', 'coin', 'flower', 'drop', 'wind', 'confetti', 'megaphone', 'clock', 'bed')),
  effect text not null default 'none' check (effect in ('none', 'shake', 'smoke', 'ants')),
  is_active boolean not null default true,
  sort_order integer not null default 0,
  updated_at timestamptz not null default now()
);
alter table public.table_actions enable row level security;
revoke all on public.table_actions from public, anon, authenticated;

-- Seeder: the five actions that were built into the game, plus a few extra ideas (inactive).
insert into public.table_actions (code, title, line, icon, effect, is_active, sort_order) values
  ('shake', 'Goncangkan meja', 'Waduh, mejanya bergoyang!', 'shake', 'shake', true, 1),
  ('coffee', 'Nitip kopi', 'Ada yang nitip kopi untuk meja!', 'coffee', 'none', true, 2),
  ('cigarette', 'Nitip rokok', 'Rokoknya datang, jangan lupa santai!', 'cigarette', 'smoke', true, 3),
  ('rice', 'Nitip nasi', 'Nasi hangat datang untuk pemain!', 'bowl', 'none', true, 4),
  ('tingle', 'Kesemutan', 'Aduh, kaki kesemutan! Goyang dulu sebentar.', 'run', 'ants', true, 5),
  ('jaja', 'Nitip jaja', 'Jaja Bali datang, ayo ngemil dulu!', 'cookie', 'none', false, 6),
  ('tepuk', 'Tepuk tangan', 'Prok prok prok! Mantap mainnya!', 'clap', 'none', false, 7),
  ('ngantuk', 'Ngantuk', 'Hoaam… ayo cepat, sudah ngantuk!', 'bed', 'none', false, 8),
  ('kipas', 'Kipasin meja', 'Gerah! Ada yang kipasin meja.', 'wind', 'none', false, 9),
  ('gamelan', 'Putar gamelan', 'Gamelan mengalun, suasana makin seru!', 'music', 'none', false, 10)
on conflict (code) do nothing;

-- ── Emoji reactions ──────────────────────────────────────────
create table if not exists public.reaction_emojis (
  emoji text primary key check (char_length(emoji) between 1 and 16 and emoji !~ '[A-Za-z0-9<>&"''[:space:]]'),
  label text not null default '' check (char_length(label) <= 30),
  is_active boolean not null default true,
  sort_order integer not null default 0
);
alter table public.reaction_emojis enable row level security;
revoke all on public.reaction_emojis from public, anon, authenticated;

-- Seeder: the eight emojis already in the game are active; the rest are ready to switch on.
insert into public.reaction_emojis (emoji, label, is_active, sort_order) values
  ('😀', 'Senyum', true, 1), ('😂', 'Ngakak', true, 2), ('😍', 'Kagum', true, 3), ('😮', 'Kaget', true, 4),
  ('👏', 'Tepuk tangan', true, 5), ('🔥', 'Panas', true, 6), ('😭', 'Nangis', true, 7), ('😎', 'Keren', true, 8),
  ('🤣', 'Guling-guling', false, 9), ('😅', 'Keringat', false, 10), ('🤔', 'Mikir', false, 11), ('😴', 'Ngantuk', false, 12),
  ('😡', 'Marah', false, 13), ('🥳', 'Pesta', false, 14), ('😱', 'Panik', false, 15), ('🙄', 'Bosan', false, 16),
  ('👍', 'Jempol', false, 17), ('🙏', 'Suksma', false, 18), ('💪', 'Semangat', false, 19), ('🤞', 'Semoga', false, 20),
  ('❤️', 'Sayang', false, 21), ('🎉', 'Hore', false, 22), ('🍀', 'Hoki', false, 23), ('☕', 'Ngopi', false, 24),
  ('🌺', 'Bunga', false, 25), ('🐓', 'Ayam', false, 26), ('🃏', 'Kartu', false, 27), ('💤', 'Tidur', false, 28)
on conflict (emoji) do nothing;

-- ── Public reads (the game menu) ─────────────────────────────
create or replace function public.get_table_actions()
returns table (code text, title text, line text, icon text, effect text)
language sql stable security definer set search_path = '' as $$
  select a.code, a.title, a.line, a.icon, a.effect from public.table_actions a
  where a.is_active order by a.sort_order, a.code;
$$;

create or replace function public.get_reaction_emojis()
returns table (emoji text, label text)
language sql stable security definer set search_path = '' as $$
  select r.emoji, r.label from public.reaction_emojis r where r.is_active order by r.sort_order, r.emoji;
$$;

-- ── Admin ────────────────────────────────────────────────────
create or replace function public.admin_list_table_actions()
returns table (code text, title text, line text, icon text, effect text, is_active boolean, sort_order integer, updated_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.ceki_assert_admin();
  return query select a.code, a.title, a.line, a.icon, a.effect, a.is_active, a.sort_order, a.updated_at
    from public.table_actions a order by a.sort_order, a.code;
end $$;

-- p: { old_code?, code, title, line, icon, effect, is_active, sort_order }
create or replace function public.admin_save_table_action(p jsonb)
returns text language plpgsql security definer set search_path = '' as $$
declare v_old text := nullif(p ->> 'old_code', ''); v_code text := lower(trim(p ->> 'code'));
begin
  perform public.ceki_assert_admin();
  if v_old is null then
    insert into public.table_actions (code, title, line, icon, effect, is_active, sort_order)
    values (v_code, trim(p ->> 'title'), trim(p ->> 'line'), p ->> 'icon', coalesce(nullif(p ->> 'effect', ''), 'none'),
      coalesce((p ->> 'is_active')::boolean, true), coalesce((p ->> 'sort_order')::integer, 0));
  else
    update public.table_actions a set code = v_code, title = trim(p ->> 'title'), line = trim(p ->> 'line'), icon = p ->> 'icon',
      effect = coalesce(nullif(p ->> 'effect', ''), 'none'), is_active = coalesce((p ->> 'is_active')::boolean, true),
      sort_order = coalesce((p ->> 'sort_order')::integer, 0), updated_at = now()
    where a.code = v_old;
    if not found then raise exception 'Aksi tidak ditemukan.'; end if;
  end if;
  return v_code;
end $$;

create or replace function public.admin_delete_table_action(p_code text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform public.ceki_assert_admin();
  delete from public.table_actions a where a.code = p_code;
end $$;

create or replace function public.admin_list_reaction_emojis()
returns table (emoji text, label text, is_active boolean, sort_order integer)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.ceki_assert_admin();
  return query select r.emoji, r.label, r.is_active, r.sort_order from public.reaction_emojis r order by r.sort_order, r.emoji;
end $$;

create or replace function public.admin_save_reaction_emoji(p_old_emoji text, p_emoji text, p_label text, p_active boolean, p_sort integer)
returns text language plpgsql security definer set search_path = '' as $$
declare v_emoji text := trim(coalesce(p_emoji, ''));
begin
  perform public.ceki_assert_admin();
  if v_emoji = '' then raise exception 'Isi emoji.'; end if;
  if p_old_emoji is null then
    insert into public.reaction_emojis (emoji, label, is_active, sort_order)
      values (v_emoji, coalesce(trim(p_label), ''), coalesce(p_active, true), coalesce(p_sort, 0));
  else
    update public.reaction_emojis r set emoji = v_emoji, label = coalesce(trim(p_label), ''),
      is_active = coalesce(p_active, true), sort_order = coalesce(p_sort, 0)
    where r.emoji = p_old_emoji;
    if not found then raise exception 'Emoji tidak ditemukan.'; end if;
  end if;
  return v_emoji;
end $$;

create or replace function public.admin_delete_reaction_emoji(p_emoji text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform public.ceki_assert_admin();
  delete from public.reaction_emojis r where r.emoji = p_emoji;
end $$;

revoke all on function public.get_table_actions(), public.get_reaction_emojis(),
  public.admin_list_table_actions(), public.admin_save_table_action(jsonb), public.admin_delete_table_action(text),
  public.admin_list_reaction_emojis(), public.admin_save_reaction_emoji(text, text, text, boolean, integer),
  public.admin_delete_reaction_emoji(text)
from public, anon, authenticated;
grant execute on function public.get_table_actions(), public.get_reaction_emojis() to anon, authenticated;
grant execute on function public.admin_list_table_actions(), public.admin_save_table_action(jsonb), public.admin_delete_table_action(text),
  public.admin_list_reaction_emojis(), public.admin_save_reaction_emoji(text, text, text, boolean, integer),
  public.admin_delete_reaction_emoji(text)
to authenticated;
