-- Make the player's owned cosmetics easy to collect and add Bali-themed sets.
alter table public.store_products drop constraint if exists store_products_frame_style_check;
alter table public.store_products add constraint store_products_frame_style_check
  check (frame_style is null or frame_style in ('solid', 'double', 'glow', 'spin', 'shimmer', 'spin-glow', 'fire', 'pixel'));

insert into public.store_products
  (category_id, code, name, description, price_coins, stock_total, image_path, accent_color, frame_style, min_tier, sort_order)
select c.id, v.code, v.name, v.description, v.price, null::integer, v.image, v.color, v.style, v.min_tier, v.sort
from (values
  ('motif-kartu', 'bali-klasik-cover', 'Bali Klasik', 'Ukiran prada dan pola geringsing dengan warna gading, merah bata, dan emas.', 180, '/store/cover-bali-klasik.svg', null, null, null, 10),
  ('motif-kartu', 'bali-modern-cover', 'Bali Modern', 'Geometri gapura Bali dengan garis kontemporer hijau dan emas.', 220, '/store/cover-bali-modern.svg', null, null, null, 11),
  ('motif-kartu', 'bali-8bit-cover', 'Bali 8-Bit', 'Pola pixel terinspirasi candi bentar dan motif ceki.', 240, '/store/cover-bali-8bit.svg', null, null, null, 12),
  ('motif-kartu', 'bali-minimal-cover', 'Bali Minimalis', 'Pola minimal dengan aksen matahari dan garis tenun.', 200, '/store/cover-bali-minimal.svg', null, null, null, 13),
  ('motif-kartu', 'bali-abstrak-cover', 'Bali Abstrak', 'Lengkung warna dan bentuk abstrak yang mengambil inspirasi dari ombak dan ukiran.', 260, '/store/cover-bali-abstrak.svg', null, null, null, 14),
  ('bingkai', 'bingkai-bali-klasik', 'Prada Klasik', 'Bingkai prada berlapis dengan gerak putar lembut.', 240, null, '#e8c36a', 'spin', null, 10),
  ('bingkai', 'bingkai-bali-modern', 'Cahaya Segara', 'Bingkai modern yang bersinar perlahan.', 260, null, '#55d9b3', 'glow', null, 11),
  ('bingkai', 'bingkai-bali-8bit', 'Pixel Candi', 'Bingkai pixel berdenyut seperti lampu permainan retro.', 280, null, '#f1a94b', 'pixel', null, 12),
  ('bingkai', 'bingkai-bali-minimal', 'Garis Tenun', 'Bingkai tipis dengan kilau yang menyapu perlahan.', 220, null, '#e8e0bd', 'shimmer', null, 13),
  ('bingkai', 'bingkai-bali-abstrak', 'Nyala Barong', 'Kilau berapi yang berdenyut dengan warna merah dan jingga.', 340, null, '#ff654c', 'fire', 'mas', 14)
) as v(category, code, name, description, price, image, color, style, min_tier, sort)
join public.store_categories c on c.code = v.category
on conflict (code) do nothing;

-- Return equipped public skins alongside player avatar data for the game server.
drop function if exists public.get_seat_cosmetics(uuid[]);
create function public.get_seat_cosmetics(p_user_ids uuid[])
returns table (
  user_id uuid,
  avatar_style text,
  avatar_seed text,
  frame_code text,
  rank_rp integer,
  card_back_image text,
  table_image text,
  owns_card_back_skin boolean,
  owns_table_skin boolean
)
language sql stable security definer set search_path = '' as $$
  select p.id, p.avatar_style, p.avatar_seed,
    public.ceki_public_frame(p.id), public.ceki_public_rank_rp(p.id),
    (select product.image_path from public.store_products product where 'shop-' || product.code = cosmetic.equipped_card_back),
    (select product.image_path from public.store_products product where 'shop-' || product.code = cosmetic.equipped_table),
    exists (select 1 from public.player_items item join public.store_products product on item.item_code = 'shop-' || product.code
      join public.store_categories category on category.id = product.category_id
      where item.user_id = p.id and category.item_type = 'card_back'),
    exists (select 1 from public.player_items item join public.store_products product on item.item_code = 'shop-' || product.code
      join public.store_categories category on category.id = product.category_id
      where item.user_id = p.id and category.item_type = 'table')
  from public.profiles p
  left join public.player_cosmetics cosmetic on cosmetic.user_id = p.id
  where p.id = any(p_user_ids);
$$;
revoke all on function public.get_seat_cosmetics(uuid[]) from public, anon, authenticated;
grant execute on function public.get_seat_cosmetics(uuid[]) to service_role;
