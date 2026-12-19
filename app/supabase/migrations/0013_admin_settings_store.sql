-- Admin panel backed by Supabase, grouped settings, bot names, and the Store.
--
--  * Admins are Google accounts whose e-mail is listed in admin_users
--    (seeded with anggashin@gmail.com). The check reads auth.identities, so it
--    cannot be faked by signing up with the same address through e-mail.
--  * app_settings holds every tunable number, grouped for the admin page.
--    The database functions (Poin Rank, rewards, season close) and the game
--    server (timers, bots) read them, with the old values as defaults.
--  * Store: categories, products, purchases with coins, and equipping
--    card backs, frames and table themes.
--  * Admin RPCs for the dashboard, users, coins, master data and seasons.

-- ── 1. Admins ────────────────────────────────────────────────
create table if not exists public.admin_users (
  email text primary key check (email = lower(email) and email like '%@%'),
  created_at timestamptz not null default now()
);
alter table public.admin_users enable row level security;
revoke all on public.admin_users from public, anon, authenticated;
insert into public.admin_users (email) values ('anggashin@gmail.com') on conflict do nothing;

-- True when p_user signed in with a Google identity whose e-mail is an admin.
create or replace function public.ceki_is_admin_user(p_user uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from auth.identities i
    join public.admin_users a on a.email = lower(i.identity_data ->> 'email')
    where i.user_id = p_user and i.provider = 'google'
  );
$$;

create or replace function public.ceki_is_admin()
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(public.ceki_is_admin_user(auth.uid()), false);
$$;

create or replace function public.ceki_assert_admin()
returns void language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.ceki_is_admin() then raise exception 'Khusus admin.' using errcode = '42501'; end if;
end $$;

-- ── 2. Settings ──────────────────────────────────────────────
create table if not exists public.app_settings (
  key text primary key check (key ~ '^[a-z0-9_]{2,60}$'),
  group_key text not null,
  label text not null,
  description text not null default '',
  value_type text not null check (value_type in ('int', 'bool')),
  value jsonb not null,
  default_value jsonb not null,
  min_value integer,
  max_value integer,
  unit text,
  sort_order integer not null default 0,
  is_public boolean not null default true,
  updated_at timestamptz not null default now(),
  updated_by text
);
alter table public.app_settings enable row level security;
revoke all on public.app_settings from public, anon, authenticated;

create table if not exists public.app_setting_groups (
  key text primary key,
  label text not null,
  description text not null default '',
  sort_order integer not null default 0
);
alter table public.app_setting_groups enable row level security;
revoke all on public.app_setting_groups from public, anon, authenticated;

insert into public.app_setting_groups (key, label, description, sort_order) values
  ('rank', 'Poin Rank', 'Perubahan RP setiap pertandingan online ber-rank.', 1),
  ('season', 'Hadiah Akhir Musim', 'Koin dan bingkai saat musim ditutup.', 2),
  ('daily', 'Hadiah Harian', 'Koin dari check-in dan tantangan harian.', 3),
  ('table', 'Meja & Permainan', 'Waktu tunggu dan batas di meja online. Server memuat ulang setiap menit.', 4),
  ('bot', 'Bot', 'Kecepatan bot di meja online.', 5),
  ('store', 'Store', 'Toko kosmetik dan kelangkaan produk.', 6)
on conflict (key) do update set label = excluded.label, description = excluded.description, sort_order = excluded.sort_order;

-- Seeder: inserts missing settings, keeps values an admin already changed.
insert into public.app_settings (key, group_key, label, description, value_type, value, default_value, min_value, max_value, unit, sort_order) values
  ('rp_win_per_opponent', 'rank', 'Menang Ngambah per lawan', 'RP per lawan manusia ber-akun.', 'int', '10', '10', 0, 200, 'RP', 1),
  ('rp_ngandang_per_opponent', 'rank', 'Menang Ngandang per lawan', 'RP per lawan manusia ber-akun.', 'int', '15', '15', 0, 300, 'RP', 2),
  ('rp_first_win_multiplier', 'rank', 'Pengali menang pertama hari itu', '1 berarti tanpa bonus.', 'int', '2', '2', 1, 5, '×', 3),
  ('rp_draw', 'rank', 'Nyapih (seri)', '', 'int', '2', '2', 0, 100, 'RP', 4),
  ('rp_loss', 'rank', 'Potongan saat kalah', '', 'int', '8', '8', 0, 200, 'RP', 5),
  ('rp_loss_protected_below', 'rank', 'Kalah tanpa potongan di bawah', '500 = Kepeng dan Slaka terlindungi.', 'int', '500', '500', 0, 2000, 'RP', 6),
  ('rp_mecari_bonus', 'rank', 'Bonus sempat Mecari (saat kalah)', '', 'int', '2', '2', 0, 50, 'RP', 7),
  ('rp_nyaga_bonus', 'rank', 'Bonus sempat Nyaga (saat kalah)', '', 'int', '2', '2', 0, 50, 'RP', 8),
  ('rp_repeat_limit', 'rank', 'Batas lawan sama per hari', 'Setelah sekian pertandingan, RP dibagi dua.', 'int', '5', '5', 1, 100, 'kali', 9),
  ('rp_leave_penalty', 'rank', 'Potongan keluar / terputus lama', '', 'int', '1', '1', 0, 100, 'RP', 10),

  ('season_coins_kepeng', 'season', 'Koin tier Kepeng', 'Menurut tier tertinggi musim itu.', 'int', '50', '50', 0, 100000, 'koin', 1),
  ('season_coins_slaka', 'season', 'Koin tier Slaka', '', 'int', '100', '100', 0, 100000, 'koin', 2),
  ('season_coins_mas', 'season', 'Koin tier Mas', '', 'int', '200', '200', 0, 100000, 'koin', 3),
  ('season_coins_mirah', 'season', 'Koin tier Mirah', '', 'int', '350', '350', 0, 100000, 'koin', 4),
  ('season_coins_gelungan', 'season', 'Koin tier Gelungan', '', 'int', '500', '500', 0, 100000, 'koin', 5),
  ('season_coins_raja', 'season', 'Koin tier Raja Ceki', '', 'int', '800', '800', 0, 100000, 'koin', 6),
  ('season_top_places', 'season', 'Peringkat yang dapat bingkai Top', '', 'int', '10', '10', 0, 1000, 'pemain', 7),
  ('season_juara_min_matches', 'season', 'Minimal main untuk Juara Kabupaten', '', 'int', '10', '10', 0, 1000, 'main', 8),

  ('checkin_base', 'daily', 'Check-in harian', '', 'int', '10', '10', 0, 10000, 'koin', 1),
  ('checkin_bonus_every3', 'daily', 'Bonus streak tiap 3 hari', '', 'int', '10', '10', 0, 10000, 'koin', 2),
  ('checkin_bonus_every7', 'daily', 'Bonus streak tiap 7 hari', 'Menggantikan bonus 3 hari di hari ke-7, 14, …', 'int', '25', '25', 0, 10000, 'koin', 3),
  ('challenge_reward_play', 'daily', 'Tantangan: main satu pertandingan', '', 'int', '10', '10', 0, 10000, 'koin', 4),
  ('challenge_reward_win', 'daily', 'Tantangan: raih kemenangan', '', 'int', '15', '15', 0, 10000, 'koin', 5),
  ('challenge_reward_online', 'daily', 'Tantangan: bermain online', '', 'int', '12', '12', 0, 10000, 'koin', 6),
  ('challenge_reward_mecari', 'daily', 'Tantangan: masuk Mecari', '', 'int', '12', '12', 0, 10000, 'koin', 7),
  ('challenge_reward_nyaga', 'daily', 'Tantangan: masuk Nyaga', '', 'int', '12', '12', 0, 10000, 'koin', 8),

  ('quick_match_wait_sec', 'table', 'Tunggu Ceki Kilat sebelum diisi bot', '', 'int', '120', '120', 10, 900, 'detik', 1),
  ('disconnect_grace_sec', 'table', 'Kursi ditahan saat terputus', 'Di ruang tunggu dan setelah pertandingan.', 'int', '300', '300', 10, 3600, 'detik', 2),
  ('leave_penalty_after_sec', 'table', 'Dianggap keluar setelah terputus', 'Total selama pertandingan.', 'int', '120', '120', 30, 3600, 'detik', 3),
  ('table_action_cooldown_sec', 'table', 'Jeda aksi meja', 'Kopi, rokok, nasi, dan lainnya.', 'int', '12', '12', 1, 600, 'detik', 4),
  ('spectate_delay_sec', 'table', 'Jeda tonton langsung', '', 'int', '60', '60', 10, 600, 'detik', 5),

  ('bot_think_ms', 'bot', 'Bot berpikir sebelum mengambil', '', 'int', '900', '900', 200, 10000, 'ms', 1),
  ('bot_between_actions_ms', 'bot', 'Bot jeda sebelum membuang', '', 'int', '1100', '1100', 200, 10000, 'ms', 2),

  ('store_enabled', 'store', 'Store dibuka', 'Matikan untuk menutup pembelian sementara.', 'bool', 'true', 'true', null, null, null, 1),
  ('rarity_legendary_max', 'store', 'Legendaris jika stok ≤', 'Kelangkaan dihitung otomatis dari jumlah stok.', 'int', '10', '10', 1, 100000, 'stok', 2),
  ('rarity_epic_max', 'store', 'Epik jika stok ≤', '', 'int', '50', '50', 1, 100000, 'stok', 3),
  ('rarity_rare_max', 'store', 'Langka jika stok ≤', 'Di atas ini atau tanpa batas stok: Biasa.', 'int', '200', '200', 1, 100000, 'stok', 4)
on conflict (key) do update set group_key = excluded.group_key, label = excluded.label,
  description = excluded.description, value_type = excluded.value_type, default_value = excluded.default_value,
  min_value = excluded.min_value, max_value = excluded.max_value, unit = excluded.unit, sort_order = excluded.sort_order;

create or replace function public.ceki_setting_int(p_key text, p_default integer)
returns integer language sql stable security definer set search_path = '' as $$
  select coalesce((select (s.value #>> '{}')::integer from public.app_settings s where s.key = p_key and s.value_type = 'int'), p_default);
$$;

create or replace function public.ceki_setting_bool(p_key text, p_default boolean)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce((select (s.value #>> '{}')::boolean from public.app_settings s where s.key = p_key and s.value_type = 'bool'), p_default);
$$;

-- Values the app shows to players (rules text, reward labels).
create or replace function public.get_public_settings()
returns table (key text, value jsonb)
language sql stable security definer set search_path = '' as $$
  select s.key, s.value from public.app_settings s where s.is_public;
$$;

create or replace function public.admin_list_settings()
returns table (key text, group_key text, group_label text, group_description text, group_order integer,
  label text, description text, value_type text, value jsonb, default_value jsonb,
  min_value integer, max_value integer, unit text, sort_order integer, updated_at timestamptz, updated_by text)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.ceki_assert_admin();
  return query select s.key, s.group_key, g.label, g.description, coalesce(g.sort_order, 99), s.label, s.description,
      s.value_type, s.value, s.default_value, s.min_value, s.max_value, s.unit, s.sort_order, s.updated_at, s.updated_by
    from public.app_settings s left join public.app_setting_groups g on g.key = s.group_key
    order by coalesce(g.sort_order, 99), s.sort_order, s.key;
end $$;

create or replace function public.admin_set_setting(p_key text, p_value jsonb)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare v_setting public.app_settings; v_int integer;
begin
  perform public.ceki_assert_admin();
  select * into v_setting from public.app_settings s where s.key = p_key for update;
  if not found then raise exception 'Setting tidak dikenal.'; end if;
  if v_setting.value_type = 'bool' then
    if jsonb_typeof(p_value) <> 'boolean' then raise exception 'Nilai harus ya atau tidak.'; end if;
  else
    if jsonb_typeof(p_value) <> 'number' or (p_value #>> '{}') !~ '^-?\d+$' then raise exception 'Nilai harus bilangan bulat.'; end if;
    v_int := (p_value #>> '{}')::integer;
    if v_setting.min_value is not null and v_int < v_setting.min_value then raise exception 'Minimal %.', v_setting.min_value; end if;
    if v_setting.max_value is not null and v_int > v_setting.max_value then raise exception 'Maksimal %.', v_setting.max_value; end if;
  end if;
  update public.app_settings s set value = p_value, updated_at = now(), updated_by = auth.jwt() ->> 'email'
    where s.key = p_key;
  return p_value;
end $$;

-- ── 3. Bot names (master data) ───────────────────────────────
create table if not exists public.bot_names (
  name text primary key check (char_length(name) between 2 and 20),
  is_active boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamptz not null default now()
);
alter table public.bot_names enable row level security;
revoke all on public.bot_names from public, anon, authenticated;
insert into public.bot_names (name, sort_order) values
  ('Wayan Sari', 1), ('Made Satria', 2), ('Ayu Purnami', 3), ('Komang Dwi', 4), ('Ketut Mahendra', 5),
  ('Kadek Pradnyana', 6), ('Putu Lestari', 7), ('Gede Pramana', 8), ('Ni Luh Cempaka', 9), ('Nyoman Arta', 10),
  ('Luh Sekar', 11), ('I Made Surya', 12)
on conflict (name) do nothing;

-- ── 4. Store ─────────────────────────────────────────────────
create table if not exists public.store_categories (
  id uuid primary key default gen_random_uuid(),
  code text not null unique check (code ~ '^[a-z0-9-]{2,40}$'),
  name text not null check (char_length(name) between 2 and 40),
  description text not null default '',
  item_type text not null check (item_type in ('card_back', 'frame', 'table')),
  sort_order integer not null default 0,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.store_products (
  id uuid primary key default gen_random_uuid(),
  category_id uuid not null references public.store_categories(id),
  code text not null unique check (code ~ '^[a-z0-9-]{2,58}$'),
  name text not null check (char_length(name) between 2 and 60),
  description text not null default '' check (char_length(description) <= 500),
  price_coins integer not null check (price_coins >= 0),
  -- Null = unlimited. Rarity follows the stock (rarity_* settings).
  stock_total integer check (stock_total is null or stock_total > 0),
  sold_count integer not null default 0 check (sold_count >= 0),
  -- Storage path in bucket store-items, or an app path such as /store/x.svg.
  image_path text check (image_path is null or char_length(image_path) <= 300),
  -- Frames are drawn by the app: ring colour and style.
  accent_color text check (accent_color is null or accent_color ~ '^#[0-9a-fA-F]{6}$'),
  frame_style text check (frame_style is null or frame_style in ('solid', 'double', 'glow')),
  min_tier text check (min_tier is null or min_tier in ('kepeng', 'slaka', 'mas', 'mirah', 'gelungan', 'raja')),
  available_from timestamptz,
  available_until timestamptz,
  is_featured boolean not null default false,
  is_active boolean not null default true,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (stock_total is null or sold_count <= stock_total),
  check (available_until is null or available_from is null or available_until > available_from)
);
create index if not exists store_products_category_idx on public.store_products (category_id, sort_order);

create table if not exists public.store_purchases (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  product_id uuid not null references public.store_products(id),
  price_coins integer not null,
  created_at timestamptz not null default now(),
  unique (user_id, product_id)
);
create index if not exists store_purchases_recent_idx on public.store_purchases (created_at desc);

alter table public.store_categories enable row level security;
alter table public.store_products enable row level security;
alter table public.store_purchases enable row level security;
revoke all on public.store_categories, public.store_products, public.store_purchases from public, anon, authenticated;

-- Store items share player_items with season rewards.
alter table public.player_items drop constraint if exists player_items_item_type_check;
alter table public.player_items add constraint player_items_item_type_check check (item_type in ('frame', 'card_back', 'table'));
alter table public.player_cosmetics
  add column if not exists equipped_card_back text,
  add column if not exists equipped_table text;

create or replace function public.ceki_rarity(p_stock integer)
returns text language sql stable security definer set search_path = '' as $$
  select case when p_stock is null then 'common'
    when p_stock <= public.ceki_setting_int('rarity_legendary_max', 10) then 'legendary'
    when p_stock <= public.ceki_setting_int('rarity_epic_max', 50) then 'epic'
    when p_stock <= public.ceki_setting_int('rarity_rare_max', 200) then 'rare'
    else 'common' end;
$$;

create or replace function public.ceki_tier_floor(p_tier text)
returns integer language sql immutable set search_path = '' as $$
  select case p_tier when 'raja' then 2000 when 'gelungan' then 1400 when 'mirah' then 900
    when 'mas' then 500 when 'slaka' then 200 else 0 end;
$$;

-- Seeder: three categories (card backs first) and sample products.
insert into public.store_categories (code, name, description, item_type, sort_order) values
  ('motif-kartu', 'Motif Kartu', 'Punggung kartu yang kamu lihat di meja.', 'card_back', 1),
  ('bingkai', 'Bingkai', 'Bingkai avatar yang terlihat semua pemain.', 'frame', 2),
  ('meja', 'Meja', 'Tema meja permainan di layarmu.', 'table', 3)
on conflict (code) do nothing;

insert into public.store_products (category_id, code, name, description, price_coins, stock_total, image_path, accent_color, frame_style, min_tier, sort_order)
select c.id, v.code, v.name, v.description, v.price, v.stock, v.image, v.color, v.style, v.min_tier, v.sort
from (values
  ('motif-kartu', 'kartu-endek', 'Endek Merah', 'Motif tenun endek khas Bali.', 150, null::integer, '/store/card-back-endek.svg', null, null, null, 1),
  ('motif-kartu', 'kartu-poleng', 'Poleng', 'Kotak hitam putih kain poleng.', 300, 200, '/store/card-back-poleng.svg', null, null, null, 2),
  ('motif-kartu', 'kartu-prada', 'Prada Emas', 'Ukiran prada emas di atas merah tua.', 600, 30, '/store/card-back-prada.svg', null, null, 'slaka', 3),
  ('bingkai', 'bingkai-giok', 'Bingkai Giok', 'Cincin hijau giok.', 120, null, '/store/frame-giok.svg', '#3ecf8e', 'solid', null, 1),
  ('bingkai', 'bingkai-kembang', 'Bingkai Kembang', 'Cincin ganda merah muda.', 250, 100, '/store/frame-kembang.svg', '#ff7ab8', 'double', null, 2),
  ('bingkai', 'bingkai-naga', 'Bingkai Naga', 'Cincin merah menyala, hanya 10 buah.', 900, 10, '/store/frame-naga.svg', '#ff4d4d', 'glow', 'mas', 3),
  ('meja', 'meja-jati', 'Meja Kayu Jati', 'Meja kayu jati hangat.', 200, null, '/store/table-jati.svg', null, null, null, 1),
  ('meja', 'meja-segara', 'Meja Segara', 'Biru laut Sanur.', 350, 150, '/store/table-segara.svg', null, null, null, 2),
  ('meja', 'meja-pura-malam', 'Meja Pura Malam', 'Langit malam dan siluet pura.', 700, 40, '/store/table-pura-malam.svg', null, null, 'mas', 3)
) as v(category, code, name, description, price, stock, image, color, style, min_tier, sort)
join public.store_categories c on c.code = v.category
on conflict (code) do nothing;

create or replace function public.get_store_categories()
returns table (id uuid, code text, name text, description text, item_type text, sort_order integer)
language sql stable security definer set search_path = '' as $$
  select c.id, c.code, c.name, c.description, c.item_type, c.sort_order
  from public.store_categories c where c.is_active order by c.sort_order, c.name;
$$;

-- Products on sale now, plus whether the signed-in player owns or wears them.
create or replace function public.get_store_products()
returns table (id uuid, category_id uuid, code text, item_code text, name text, description text,
  price_coins integer, stock_total integer, stock_left integer, rarity text, image_path text,
  accent_color text, frame_style text, min_tier text, available_until timestamptz, is_featured boolean,
  owned boolean, equipped boolean)
language sql stable security definer set search_path = '' as $$
  with eq as (
    select c.equipped_frame, c.equipped_card_back, c.equipped_table
    from public.player_cosmetics c where c.user_id = auth.uid()
  )
  select p.id, p.category_id, p.code, 'shop-' || p.code, p.name, p.description, p.price_coins, p.stock_total,
    case when p.stock_total is null then null else p.stock_total - p.sold_count end,
    public.ceki_rarity(p.stock_total), p.image_path, p.accent_color, p.frame_style, p.min_tier, p.available_until, p.is_featured,
    exists (select 1 from public.player_items i where i.user_id = auth.uid() and i.item_code = 'shop-' || p.code),
    coalesce('shop-' || p.code in ((select equipped_frame from eq), (select equipped_card_back from eq), (select equipped_table from eq)), false)
  from public.store_products p join public.store_categories c on c.id = p.category_id
  where c.is_active and (p.is_active or exists (
      select 1 from public.player_items i where i.user_id = auth.uid() and i.item_code = 'shop-' || p.code))
    and (p.available_from is null or p.available_from <= now() or exists (
      select 1 from public.player_items i where i.user_id = auth.uid() and i.item_code = 'shop-' || p.code))
  order by c.sort_order, p.is_featured desc, p.sort_order, p.name;
$$;

-- Frame look of every store frame, so any client can draw another player's frame.
create or replace function public.get_store_frame_styles()
returns table (item_code text, accent_color text, frame_style text)
language sql stable security definer set search_path = '' as $$
  select 'shop-' || p.code, p.accent_color, coalesce(p.frame_style, 'solid')
  from public.store_products p join public.store_categories c on c.id = p.category_id
  where c.item_type = 'frame' and p.accent_color is not null;
$$;

create or replace function public.buy_store_product(p_product_id uuid)
returns table (balance bigint, item_code text)
language plpgsql security definer set search_path = '' as $$
declare
  v_user uuid := auth.uid();
  v_product record;
  v_purchase uuid := gen_random_uuid();
  v_balance bigint;
  v_code text;
begin
  if v_user is null or coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) then
    raise exception 'Masuk dengan akun Google untuk membeli.';
  end if;
  if not public.ceki_setting_bool('store_enabled', true) then raise exception 'Store sedang ditutup.'; end if;
  select p.*, c.item_type, c.is_active as category_active into v_product
    from public.store_products p join public.store_categories c on c.id = p.category_id
    where p.id = p_product_id for update of p;
  if not found or not v_product.is_active or not v_product.category_active then raise exception 'Produk tidak tersedia.'; end if;
  if v_product.available_from is not null and v_product.available_from > now() then raise exception 'Produk belum dijual.'; end if;
  if v_product.available_until is not null and v_product.available_until <= now() then raise exception 'Masa jual produk sudah berakhir.'; end if;
  if v_product.stock_total is not null and v_product.sold_count >= v_product.stock_total then raise exception 'Stok habis.'; end if;
  v_code := 'shop-' || v_product.code;
  if exists (select 1 from public.player_items i where i.user_id = v_user and i.item_code = v_code) then
    raise exception 'Kamu sudah memiliki produk ini.';
  end if;
  if v_product.min_tier is not null and public.ceki_current_rp(v_user) < public.ceki_tier_floor(v_product.min_tier) then
    raise exception 'Butuh rank minimal %.', initcap(v_product.min_tier);
  end if;

  v_balance := public.ceki_credit_coins(v_user, -v_product.price_coins, 'spend', v_purchase::text);
  if v_balance is null then v_balance := (select w.coins from public.player_wallet w where w.user_id = v_user); end if;
  insert into public.store_purchases (id, user_id, product_id, price_coins) values (v_purchase, v_user, v_product.id, v_product.price_coins);
  insert into public.player_items (user_id, item_code, item_type, source) values (v_user, v_code, v_product.item_type, 'purchase');
  update public.store_products p set sold_count = p.sold_count + 1, updated_at = now() where p.id = v_product.id;
  return query select coalesce(v_balance, 0), v_code;
end $$;

-- Equip a card back or table theme (null = default). Frames use set_my_frame.
create or replace function public.set_my_cosmetic(p_kind text, p_code text)
returns text language plpgsql security definer set search_path = '' as $$
begin
  if auth.uid() is null or coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) then
    raise exception 'Masuk dengan akun untuk memakai item.';
  end if;
  if p_kind not in ('card_back', 'table') then raise exception 'Jenis item tidak dikenal.'; end if;
  if p_code is not null and not exists (
    select 1 from public.player_items i where i.user_id = auth.uid() and i.item_code = p_code and i.item_type = p_kind
  ) then raise exception 'Item ini belum kamu miliki.'; end if;
  insert into public.player_cosmetics (user_id) values (auth.uid()) on conflict (user_id) do nothing;
  if p_kind = 'card_back' then
    update public.player_cosmetics c set equipped_card_back = p_code, updated_at = now() where c.user_id = auth.uid();
  else
    update public.player_cosmetics c set equipped_table = p_code, updated_at = now() where c.user_id = auth.uid();
  end if;
  return p_code;
end $$;

-- Equipped items with their images, so the app can apply them.
create or replace function public.get_my_cosmetics()
returns table (frame_code text, card_back_code text, card_back_image text, table_code text, table_image text)
language sql stable security definer set search_path = '' as $$
  select coalesce(c.equipped_frame, 'rank'), c.equipped_card_back,
    (select p.image_path from public.store_products p where 'shop-' || p.code = c.equipped_card_back),
    c.equipped_table,
    (select p.image_path from public.store_products p where 'shop-' || p.code = c.equipped_table)
  from (select auth.uid() as uid) u
  left join public.player_cosmetics c on c.user_id = u.uid
  where u.uid is not null;
$$;

-- ── 5. Product images in Supabase Storage ────────────────────
-- Public bucket "store-items"; only admins may upload, replace or delete.
do $$
begin
  if exists (select 1 from information_schema.tables where table_schema = 'storage' and table_name = 'buckets') then
    insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
      values ('store-items', 'store-items', true, 1048576, array['image/png', 'image/jpeg', 'image/webp', 'image/svg+xml'])
      on conflict (id) do update set public = true, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;
    execute 'drop policy if exists "Store images are public" on storage.objects';
    execute 'create policy "Store images are public" on storage.objects for select using (bucket_id = ''store-items'')';
    execute 'drop policy if exists "Admins upload store images" on storage.objects';
    execute 'create policy "Admins upload store images" on storage.objects for insert to authenticated with check (bucket_id = ''store-items'' and public.ceki_is_admin())';
    execute 'drop policy if exists "Admins update store images" on storage.objects';
    execute 'create policy "Admins update store images" on storage.objects for update to authenticated using (bucket_id = ''store-items'' and public.ceki_is_admin())';
    execute 'drop policy if exists "Admins delete store images" on storage.objects';
    execute 'create policy "Admins delete store images" on storage.objects for delete to authenticated using (bucket_id = ''store-items'' and public.ceki_is_admin())';
  end if;
end $$;

-- ── 6. Admin: dashboard, users, coins ────────────────────────
create or replace function public.admin_dashboard_stats()
returns jsonb language plpgsql stable security definer set search_path = '' as $$
declare
  v_today_start timestamptz := date_trunc('day', now() at time zone 'Asia/Makassar') at time zone 'Asia/Makassar';
  v_season integer := (select s.id from public.seasons s where s.starts_at = public.ceki_current_season_starts_at());
begin
  perform public.ceki_assert_admin();
  return jsonb_build_object(
    'users_total', (select count(*) from auth.users),
    'users_google', (select count(*) from auth.users u where not u.is_anonymous),
    'users_guest', (select count(*) from auth.users u where u.is_anonymous),
    'users_new_7d', (select count(*) from auth.users u where not u.is_anonymous and u.created_at >= now() - interval '7 days'),
    'players_today', (select count(distinct h.user_id) from public.game_history h where h.played_at >= v_today_start),
    'matches_today', (select count(distinct coalesce(h.match_id::text, h.game_key)) from public.game_history h where h.played_at >= v_today_start),
    'matches_7d', (select count(distinct coalesce(h.match_id::text, h.game_key)) from public.game_history h where h.played_at >= now() - interval '7 days'),
    'season_name', (select s.name from public.seasons s where s.id = v_season),
    'season_players', (select count(*) from public.player_season_stats st where st.season_id = v_season and st.matches > 0),
    'coins_in_wallets', (select coalesce(sum(w.coins), 0) from public.player_wallet w),
    'store_purchases', (select count(*) from public.store_purchases),
    'store_coins_spent', (select coalesce(sum(sp.price_coins), 0) from public.store_purchases sp),
    'tiers', (select coalesce(jsonb_object_agg(t.tier, t.n), '{}'::jsonb) from (
      select public.ceki_rank_tier(st.rp) as tier, count(*) as n from public.player_season_stats st
      where st.season_id = v_season and st.matches > 0 group by 1) t)
  );
end $$;

create or replace function public.admin_list_users(p_search text default null, p_kind text default 'all',
  p_limit integer default 50, p_offset integer default 0)
returns table (user_id uuid, display_name text, player_code text, email text, is_guest boolean, is_admin boolean,
  avatar_style text, avatar_seed text, frame_code text, rank_rp integer, coins bigint, matches bigint, wins bigint,
  last_played timestamptz, created_at timestamptz, last_sign_in_at timestamptz, total_count bigint)
language plpgsql stable security definer set search_path = '' as $$
declare v_q text := nullif(lower(trim(coalesce(p_search, ''))), '');
begin
  perform public.ceki_assert_admin();
  return query
  with base as (
    select u.id, u.email::text, u.is_anonymous, u.created_at, u.last_sign_in_at,
      p.display_name, p.player_code, p.avatar_style, p.avatar_seed
    from auth.users u left join public.profiles p on p.id = u.id
    where (p_kind = 'all' or (p_kind = 'google' and not u.is_anonymous) or (p_kind = 'guest' and u.is_anonymous))
      and (v_q is null or lower(coalesce(p.display_name, '')) like '%' || v_q || '%'
        or lower(coalesce(p.player_code, '')) like '%' || v_q || '%' or lower(coalesce(u.email::text, '')) like '%' || v_q || '%')
  ), page as (
    select b.*, count(*) over () as total from base b
    order by b.is_anonymous, coalesce(b.last_sign_in_at, b.created_at) desc
    limit greatest(1, least(p_limit, 200)) offset greatest(0, p_offset)
  )
  select pg.id, pg.display_name, pg.player_code, pg.email, pg.is_anonymous, public.ceki_is_admin_user(pg.id),
    pg.avatar_style, pg.avatar_seed, public.ceki_public_frame(pg.id), public.ceki_public_rank_rp(pg.id),
    coalesce((select w.coins from public.player_wallet w where w.user_id = pg.id), 0),
    (select count(*) from public.game_history h where h.user_id = pg.id and h.mode = 'online'),
    (select count(*) from public.game_history h where h.user_id = pg.id and h.mode = 'online' and h.outcome in ('Ngandang', 'Ngambah')),
    (select max(h.played_at) from public.game_history h where h.user_id = pg.id),
    pg.created_at, pg.last_sign_in_at, pg.total
  from page pg
  order by pg.is_anonymous, coalesce(pg.last_sign_in_at, pg.created_at) desc;
end $$;

create or replace function public.admin_user_detail(p_user uuid)
returns jsonb language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.ceki_assert_admin();
  return jsonb_build_object(
    'stats', (select jsonb_build_object(
        'matches', count(*), 'wins', count(*) filter (where h.outcome in ('Ngandang', 'Ngambah')),
        'ngandang', count(*) filter (where h.outcome = 'Ngandang'), 'ngambah', count(*) filter (where h.outcome = 'Ngambah'),
        'losses', count(*) filter (where h.outcome = 'Kalah'), 'draws', count(*) filter (where h.outcome = 'Nyapih'),
        'ranked', count(*) filter (where h.ranked))
      from public.game_history h where h.user_id = p_user and h.mode = 'online'),
    'season', (select jsonb_build_object('rp', st.rp, 'peak_rp', st.peak_rp, 'matches', st.matches, 'wins', st.wins)
      from public.player_season_stats st join public.seasons s on s.id = st.season_id
      where st.user_id = p_user and s.starts_at = public.ceki_current_season_starts_at()),
    'streak', (select jsonb_build_object('current', r.current_streak, 'best', r.best_streak, 'last_claim_day', r.last_claim_day)
      from public.player_rewards r where r.user_id = p_user),
    'recent_matches', coalesce((select jsonb_agg(m order by m.played_at desc) from (
      select h.played_at, h.outcome, h.room_code, h.opponents, h.ranked from public.game_history h
      where h.user_id = p_user order by h.played_at desc limit 10) m), '[]'::jsonb),
    'coin_ledger', coalesce((select jsonb_agg(l order by l.created_at desc) from (
      select c.created_at, c.delta, c.balance_after, c.reason, c.ref from public.coin_ledger c
      where c.user_id = p_user order by c.created_at desc limit 10) l), '[]'::jsonb),
    'items', coalesce((select jsonb_agg(i.item_code order by i.acquired_at desc) from public.player_items i where i.user_id = p_user), '[]'::jsonb),
    'seasons', coalesce((select jsonb_agg(x order by x.starts_at desc) from (
      select s.name, s.starts_at, r.final_rp, r.peak_tier, r.global_place from public.season_results r
      join public.seasons s on s.id = r.season_id where r.user_id = p_user) x), '[]'::jsonb)
  );
end $$;

create or replace function public.admin_adjust_coins(p_user uuid, p_delta integer, p_note text)
returns bigint language plpgsql security definer set search_path = '' as $$
declare v_balance bigint;
begin
  perform public.ceki_assert_admin();
  if p_delta is null or p_delta = 0 or abs(p_delta) > 1000000 then raise exception 'Jumlah koin tidak valid.'; end if;
  if coalesce(trim(p_note), '') = '' then raise exception 'Tulis alasan perubahan koin.'; end if;
  v_balance := public.ceki_credit_coins(p_user, p_delta, 'admin',
    left(trim(p_note), 80) || ' · ' || coalesce(auth.jwt() ->> 'email', 'admin') || ' · ' || gen_random_uuid()::text);
  return v_balance;
end $$;

-- ── 7. Admin: master data ────────────────────────────────────
create or replace function public.admin_list_bot_names()
returns table (name text, is_active boolean, sort_order integer)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.ceki_assert_admin();
  return query select b.name, b.is_active, b.sort_order from public.bot_names b order by b.sort_order, b.name;
end $$;

create or replace function public.admin_save_bot_name(p_old_name text, p_name text, p_active boolean, p_sort integer)
returns text language plpgsql security definer set search_path = '' as $$
declare v_name text := trim(coalesce(p_name, ''));
begin
  perform public.ceki_assert_admin();
  if char_length(v_name) not between 2 and 20 then raise exception 'Nama bot 2–20 karakter.'; end if;
  if p_old_name is null then
    insert into public.bot_names (name, is_active, sort_order) values (v_name, coalesce(p_active, true), coalesce(p_sort, 0));
  else
    update public.bot_names b set name = v_name, is_active = coalesce(p_active, true), sort_order = coalesce(p_sort, 0)
      where b.name = p_old_name;
    if not found then raise exception 'Nama bot tidak ditemukan.'; end if;
  end if;
  return v_name;
end $$;

create or replace function public.admin_delete_bot_name(p_name text)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform public.ceki_assert_admin();
  delete from public.bot_names b where b.name = p_name;
end $$;

create or replace function public.admin_list_categories()
returns table (id uuid, code text, name text, description text, item_type text, sort_order integer, is_active boolean, product_count bigint)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.ceki_assert_admin();
  return query select c.id, c.code, c.name, c.description, c.item_type, c.sort_order, c.is_active,
      (select count(*) from public.store_products p where p.category_id = c.id)
    from public.store_categories c order by c.sort_order, c.name;
end $$;

-- p: { id?, code, name, description, item_type, sort_order, is_active }
create or replace function public.admin_save_category(p jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare v_id uuid := nullif(p ->> 'id', '')::uuid;
begin
  perform public.ceki_assert_admin();
  if v_id is null then
    insert into public.store_categories (code, name, description, item_type, sort_order, is_active)
    values (lower(trim(p ->> 'code')), trim(p ->> 'name'), coalesce(trim(p ->> 'description'), ''), p ->> 'item_type',
      coalesce((p ->> 'sort_order')::integer, 0), coalesce((p ->> 'is_active')::boolean, true))
    returning id into v_id;
  else
    update public.store_categories c set code = lower(trim(p ->> 'code')), name = trim(p ->> 'name'),
      description = coalesce(trim(p ->> 'description'), ''), item_type = p ->> 'item_type',
      sort_order = coalesce((p ->> 'sort_order')::integer, 0), is_active = coalesce((p ->> 'is_active')::boolean, true),
      updated_at = now()
    where c.id = v_id;
    if not found then raise exception 'Kategori tidak ditemukan.'; end if;
  end if;
  return v_id;
end $$;

create or replace function public.admin_delete_category(p_id uuid)
returns void language plpgsql security definer set search_path = '' as $$
begin
  perform public.ceki_assert_admin();
  if exists (select 1 from public.store_products p where p.category_id = p_id) then
    raise exception 'Kategori masih punya produk. Pindahkan atau hapus produknya dulu, atau nonaktifkan kategori.';
  end if;
  delete from public.store_categories c where c.id = p_id;
end $$;

create or replace function public.admin_list_products()
returns table (id uuid, category_id uuid, category_name text, item_type text, code text, name text, description text,
  price_coins integer, stock_total integer, sold_count integer, rarity text, image_path text, accent_color text,
  frame_style text, min_tier text, available_from timestamptz, available_until timestamptz,
  is_featured boolean, is_active boolean, sort_order integer, updated_at timestamptz)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.ceki_assert_admin();
  return query select p.id, p.category_id, c.name, c.item_type, p.code, p.name, p.description, p.price_coins,
      p.stock_total, p.sold_count, public.ceki_rarity(p.stock_total), p.image_path, p.accent_color, p.frame_style,
      p.min_tier, p.available_from, p.available_until, p.is_featured, p.is_active, p.sort_order, p.updated_at
    from public.store_products p join public.store_categories c on c.id = p.category_id
    order by c.sort_order, p.sort_order, p.name;
end $$;

-- p: product fields; empty strings become null.
create or replace function public.admin_save_product(p jsonb)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_id uuid := nullif(p ->> 'id', '')::uuid;
  v_stock integer := nullif(p ->> 'stock_total', '')::integer;
  v_sold integer;
begin
  perform public.ceki_assert_admin();
  if v_id is not null then
    select sp.sold_count into v_sold from public.store_products sp where sp.id = v_id for update;
    if not found then raise exception 'Produk tidak ditemukan.'; end if;
    if v_stock is not null and v_stock < v_sold then raise exception 'Stok tidak boleh lebih kecil dari yang sudah terjual (%).', v_sold; end if;
  end if;
  if v_id is null then
    insert into public.store_products (category_id, code, name, description, price_coins, stock_total, image_path,
      accent_color, frame_style, min_tier, available_from, available_until, is_featured, is_active, sort_order)
    values ((p ->> 'category_id')::uuid, lower(trim(p ->> 'code')), trim(p ->> 'name'), coalesce(trim(p ->> 'description'), ''),
      (p ->> 'price_coins')::integer, v_stock, nullif(trim(p ->> 'image_path'), ''), nullif(p ->> 'accent_color', ''),
      nullif(p ->> 'frame_style', ''), nullif(p ->> 'min_tier', ''), nullif(p ->> 'available_from', '')::timestamptz,
      nullif(p ->> 'available_until', '')::timestamptz, coalesce((p ->> 'is_featured')::boolean, false),
      coalesce((p ->> 'is_active')::boolean, true), coalesce((p ->> 'sort_order')::integer, 0))
    returning id into v_id;
  else
    update public.store_products sp set category_id = (p ->> 'category_id')::uuid, code = lower(trim(p ->> 'code')),
      name = trim(p ->> 'name'), description = coalesce(trim(p ->> 'description'), ''), price_coins = (p ->> 'price_coins')::integer,
      stock_total = v_stock, image_path = nullif(trim(p ->> 'image_path'), ''), accent_color = nullif(p ->> 'accent_color', ''),
      frame_style = nullif(p ->> 'frame_style', ''), min_tier = nullif(p ->> 'min_tier', ''),
      available_from = nullif(p ->> 'available_from', '')::timestamptz, available_until = nullif(p ->> 'available_until', '')::timestamptz,
      is_featured = coalesce((p ->> 'is_featured')::boolean, false), is_active = coalesce((p ->> 'is_active')::boolean, true),
      sort_order = coalesce((p ->> 'sort_order')::integer, 0), updated_at = now()
    where sp.id = v_id;
  end if;
  return v_id;
end $$;

-- Sold products are only deactivated, so buyers keep their item.
create or replace function public.admin_delete_product(p_id uuid)
returns text language plpgsql security definer set search_path = '' as $$
begin
  perform public.ceki_assert_admin();
  if exists (select 1 from public.store_purchases sp where sp.product_id = p_id) then
    update public.store_products p set is_active = false, updated_at = now() where p.id = p_id;
    return 'deactivated';
  end if;
  delete from public.store_products p where p.id = p_id;
  return 'deleted';
end $$;

-- ── 8. Admin: seasons ────────────────────────────────────────
create or replace function public.admin_list_seasons()
returns table (id integer, name text, starts_at timestamptz, ends_at timestamptz, status text, players bigint, ranked_matches bigint)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.ceki_assert_admin();
  return query select s.id, s.name, s.starts_at, s.ends_at, s.status,
      (select count(*) from public.player_season_stats st where st.season_id = s.id and st.matches > 0),
      (select count(distinct l.match_id) from public.rank_point_ledger l where l.season_id = s.id)
    from public.seasons s order by s.starts_at desc;
end $$;

create or replace function public.admin_season_top(p_season_id integer, p_limit integer default 20)
returns table (place bigint, user_id uuid, display_name text, player_code text, avatar_style text, avatar_seed text,
  rp integer, peak_rp integer, matches integer, wins integer)
language plpgsql stable security definer set search_path = '' as $$
begin
  perform public.ceki_assert_admin();
  return query select row_number() over (order by st.rp desc, st.peak_rp desc, st.wins desc, st.user_id),
      st.user_id, p.display_name, p.player_code, p.avatar_style, p.avatar_seed, st.rp, st.peak_rp, st.matches, st.wins
    from public.player_season_stats st left join public.profiles p on p.id = st.user_id
    where st.season_id = p_season_id and st.matches > 0
    order by st.rp desc, st.peak_rp desc, st.wins desc, st.user_id
    limit greatest(1, least(p_limit, 100));
end $$;

-- ── 9. Settings now drive the reward rules ───────────────────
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
  v_win integer := public.ceki_setting_int('rp_win_per_opponent', 10);
  v_ngandang integer := public.ceki_setting_int('rp_ngandang_per_opponent', 15);
  v_first_mult integer := public.ceki_setting_int('rp_first_win_multiplier', 2);
  v_draw integer := public.ceki_setting_int('rp_draw', 2);
  v_loss integer := public.ceki_setting_int('rp_loss', 8);
  v_protect integer := public.ceki_setting_int('rp_loss_protected_below', 500);
  v_mecari integer := public.ceki_setting_int('rp_mecari_bonus', 2);
  v_nyaga integer := public.ceki_setting_int('rp_nyaga_bonus', 2);
  v_repeat integer := public.ceki_setting_int('rp_repeat_limit', 5);
  v_leave integer := public.ceki_setting_int('rp_leave_penalty', 1);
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
      v_delta := (case when v_outcome = 'Ngandang' then v_ngandang else v_win end) * v_ranked_opp;
      v_reasons := array[lower(v_outcome)];
      if not exists (
        select 1 from public.rank_point_ledger l
        where l.user_id = p.uid and l.outcome in ('Ngandang', 'Ngambah')
          and (l.created_at at time zone 'Asia/Makassar')::date = v_today
      ) and v_first_mult > 1 then
        v_delta := v_delta * v_first_mult;
        v_reasons := v_reasons || 'first_win'::text;
      end if;
    elsif v_outcome = 'Nyapih' then
      v_delta := v_draw;
      v_reasons := array['nyapih'];
    else
      if v_before < v_protect then
        v_delta := 0;
        v_reasons := array['loss_protected'];
      else
        v_delta := -v_loss;
        v_reasons := array['loss'];
      end if;
      if p.mecari and v_mecari > 0 then v_delta := v_delta + v_mecari; v_reasons := v_reasons || 'mecari'::text; end if;
      if p.nyaga and v_nyaga > 0 then v_delta := v_delta + v_nyaga; v_reasons := v_reasons || 'nyaga'::text; end if;
    end if;

    if v_delta > 0 and (
      select count(*) from public.rank_point_ledger l
      where l.user_id = p.uid and l.opponents_key = v_opp_key
        and (l.created_at at time zone 'Asia/Makassar')::date = v_today
    ) >= v_repeat then
      v_delta := v_delta / 2;
      v_reasons := v_reasons || 'repeat_opponents'::text;
    end if;

    -- The server sends connected = false only after leave_penalty_after_sec offline in total.
    if not p.connected and v_leave > 0 then
      v_delta := v_delta - v_leave;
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

create or replace function public.claim_daily_checkin()
returns table (claimed boolean, points_awarded integer, current_streak integer, total_points bigint)
language plpgsql security definer set search_path = ''
as $$
declare
  v_user uuid := auth.uid();
  v_today date := (now() at time zone 'Asia/Makassar')::date;
  v_last_day date;
  v_streak integer;
  v_award integer;
  v_total bigint;
begin
  if v_user is null then raise exception 'Masuk untuk mengambil koin harian.'; end if;
  if coalesce((auth.jwt() ->> 'is_anonymous')::boolean, false) then
    raise exception 'Hubungkan akun agar koin login harian dapat disimpan.';
  end if;
  insert into public.player_rewards (user_id) values (v_user) on conflict (user_id) do nothing;
  select pr.last_claim_day into v_last_day
    from public.player_rewards pr where pr.user_id = v_user for update;

  if v_last_day = v_today then
    return query select false, 0,
      (select pr.current_streak from public.player_rewards pr where pr.user_id = v_user),
      (select coalesce(w.coins, 0) from public.player_wallet w where w.user_id = v_user)::bigint;
    return;
  end if;

  v_streak := case when v_last_day = v_today - 1
    then (select pr.current_streak + 1 from public.player_rewards pr where pr.user_id = v_user)
    else 1 end;
  v_award := public.ceki_setting_int('checkin_base', 10) + case
    when v_streak % 7 = 0 then public.ceki_setting_int('checkin_bonus_every7', 25)
    when v_streak % 3 = 0 then public.ceki_setting_int('checkin_bonus_every3', 10) else 0 end;

  insert into public.player_daily_checkins (user_id, checkin_day, streak, points_awarded)
    values (v_user, v_today, v_streak, v_award);
  update public.player_rewards pr
    set current_streak = v_streak,
        best_streak = greatest(pr.best_streak, v_streak),
        last_claim_day = v_today
    where pr.user_id = v_user;
  v_total := coalesce(public.ceki_credit_coins(v_user, v_award, 'checkin', v_today::text),
    (select w.coins from public.player_wallet w where w.user_id = v_user));
  return query select true, v_award, v_streak, v_total;
end;
$$;

create or replace function public.get_my_daily_challenges()
returns table(challenge_code text,title text,description text,target integer,progress integer,reward integer,completed boolean,claimed boolean)
language sql stable security definer set search_path = '' as $$
 with dayinfo as(select (now() at time zone 'Asia/Makassar')::date d),
 defs as(select * from(values
  ('play','Main satu pertandingan','Selesaikan satu pertandingan online.',1,public.ceki_setting_int('challenge_reward_play',10)),
  ('win','Raih kemenangan','Menangkan satu pertandingan online.',1,public.ceki_setting_int('challenge_reward_win',15)),
  ('online','Bermain online','Selesaikan pertandingan online.',1,public.ceki_setting_int('challenge_reward_online',12)),
  ('mecari','Masuk posisi Mecari','Capai posisi Mecari dalam pertandingan.',1,public.ceki_setting_int('challenge_reward_mecari',12)),
  ('nyaga','Masuk posisi Nyaga','Capai posisi Nyaga dalam pertandingan.',1,public.ceki_setting_int('challenge_reward_nyaga',12))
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

create or replace function public.close_season(p_season_id integer)
returns integer language plpgsql security definer set search_path = '' as $$
declare
  v_status text;
  v_count integer := 0;
  v_coins integer;
  v_frames text[];
  r record;
begin
  select s.status into v_status from public.seasons s where s.id = p_season_id for update;
  if v_status is null or v_status = 'closed' then return 0; end if;

  insert into public.season_results (user_id, season_id, final_rp, peak_rp, final_tier, peak_tier,
    global_place, region, region_place, matches, wins, ngandang, ngambah)
  select st.user_id, st.season_id, st.rp, st.peak_rp,
    public.ceki_rank_tier(st.rp), public.ceki_rank_tier(st.peak_rp),
    row_number() over (order by st.rp desc, st.peak_rp desc, st.wins desc, st.user_id),
    p.location_region,
    case when p.location_region is not null then row_number() over (
      partition by p.location_region order by st.rp desc, st.peak_rp desc, st.wins desc, st.user_id) end,
    st.matches, st.wins, st.ngandang, st.ngambah
  from public.player_season_stats st
  left join public.profiles p on p.id = st.user_id
  where st.season_id = p_season_id and st.matches > 0
  on conflict (user_id, season_id) do nothing;

  for r in select sr.* from public.season_results sr where sr.season_id = p_season_id loop
    v_coins := public.ceki_setting_int('season_coins_' || r.peak_tier, case r.peak_tier when 'raja' then 800
      when 'gelungan' then 500 when 'mirah' then 350 when 'mas' then 200 when 'slaka' then 100 else 50 end);
    v_frames := array['season-' || p_season_id || '-' || r.peak_tier];
    if r.global_place <= public.ceki_setting_int('season_top_places', 10) then v_frames := v_frames || ('season-' || p_season_id || '-top10'); end if;
    if r.region_place = 1 and r.matches >= public.ceki_setting_int('season_juara_min_matches', 10) then v_frames := v_frames || ('season-' || p_season_id || '-juara'); end if;

    insert into public.player_items (user_id, item_code, item_type, source, season_id)
      select r.user_id, f, 'frame', 'season_reward', p_season_id from unnest(v_frames) f
      on conflict (user_id, item_code) do nothing;
    perform public.ceki_credit_coins(r.user_id, v_coins, 'season_reward', p_season_id::text);
    update public.season_results sr set coins_awarded = v_coins, frame_codes = v_frames
      where sr.user_id = r.user_id and sr.season_id = p_season_id;
    v_count := v_count + 1;
  end loop;

  update public.seasons s set status = 'closed', closed_at = now() where s.id = p_season_id;
  return v_count;
end $$;

-- ── 10. Grants ───────────────────────────────────────────────
revoke all on function
  public.ceki_is_admin_user(uuid), public.ceki_assert_admin(), public.ceki_setting_int(text, integer),
  public.ceki_setting_bool(text, boolean), public.ceki_rarity(integer),
  public.admin_list_settings(), public.admin_set_setting(text, jsonb),
  public.admin_dashboard_stats(), public.admin_list_users(text, text, integer, integer), public.admin_user_detail(uuid),
  public.admin_adjust_coins(uuid, integer, text), public.admin_list_bot_names(), public.admin_save_bot_name(text, text, boolean, integer),
  public.admin_delete_bot_name(text), public.admin_list_categories(), public.admin_save_category(jsonb),
  public.admin_delete_category(uuid), public.admin_list_products(), public.admin_save_product(jsonb),
  public.admin_delete_product(uuid), public.admin_list_seasons(), public.admin_season_top(integer, integer),
  public.buy_store_product(uuid), public.set_my_cosmetic(text, text), public.get_my_cosmetics(),
  public.ceki_is_admin(), public.get_public_settings(), public.get_store_categories(), public.get_store_products(),
  public.get_store_frame_styles()
from public, anon, authenticated;

grant execute on function public.ceki_is_admin_user(uuid) to service_role;
grant execute on function
  public.ceki_is_admin(), public.admin_list_settings(), public.admin_set_setting(text, jsonb),
  public.admin_dashboard_stats(), public.admin_list_users(text, text, integer, integer), public.admin_user_detail(uuid),
  public.admin_adjust_coins(uuid, integer, text), public.admin_list_bot_names(), public.admin_save_bot_name(text, text, boolean, integer),
  public.admin_delete_bot_name(text), public.admin_list_categories(), public.admin_save_category(jsonb),
  public.admin_delete_category(uuid), public.admin_list_products(), public.admin_save_product(jsonb),
  public.admin_delete_product(uuid), public.admin_list_seasons(), public.admin_season_top(integer, integer),
  public.buy_store_product(uuid), public.set_my_cosmetic(text, text), public.get_my_cosmetics()
to authenticated;
grant execute on function public.get_public_settings(), public.get_store_categories(), public.get_store_products(),
  public.get_store_frame_styles(), public.ceki_tier_floor(text)
to anon, authenticated;
