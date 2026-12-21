-- Swap the first Bali collection to optimized generated artwork and add five table skins.
update public.store_products set image_path = case code
  when 'bali-klasik-cover' then '/store/cover-bali-klasik.webp'
  when 'bali-modern-cover' then '/store/cover-bali-modern.webp'
  when 'bali-8bit-cover' then '/store/cover-bali-8bit.webp'
  when 'bali-minimal-cover' then '/store/cover-bali-minimal.webp'
  when 'bali-abstrak-cover' then '/store/cover-bali-abstrak.webp'
  when 'bingkai-bali-klasik' then '/store/frame-bali-klasik.webp'
  when 'bingkai-bali-modern' then '/store/frame-bali-modern.webp'
  when 'bingkai-bali-8bit' then '/store/frame-bali-8bit.webp'
  when 'bingkai-bali-minimal' then '/store/frame-bali-minimal.webp'
  when 'bingkai-bali-abstrak' then '/store/frame-bali-abstrak.webp'
end,
  updated_at = now()
where code in (
  'bali-klasik-cover', 'bali-modern-cover', 'bali-8bit-cover', 'bali-minimal-cover', 'bali-abstrak-cover',
  'bingkai-bali-klasik', 'bingkai-bali-modern', 'bingkai-bali-8bit', 'bingkai-bali-minimal', 'bingkai-bali-abstrak'
);

insert into public.store_products
  (category_id, code, name, description, price_coins, stock_total, image_path, accent_color, frame_style, min_tier, sort_order)
select c.id, v.code, v.name, v.description, v.price, null::integer, v.image, null::text, null::text, null::text, v.sort
from (values
  ('meja-bali-klasik', 'Meja Prada', 'Felt hijau klasik dengan sulaman prada dan endek.', 360, '/store/table-bali-klasik.webp', 10),
  ('meja-bali-modern', 'Meja Candi Bentar', 'Garis kontemporer dan aksen candi Bali.', 380, '/store/table-bali-modern.webp', 11),
  ('meja-bali-8bit', 'Meja Pixel Pura', 'Arena retro pixel dengan ornamen Bali.', 400, '/store/table-bali-8bit.webp', 12),
  ('meja-bali-minimal', 'Meja Endek', 'Permukaan tenang dengan detail tenun minimal.', 350, '/store/table-bali-minimal.webp', 13),
  ('meja-bali-abstrak', 'Meja Segara', 'Alur ombak abstrak bernuansa Bali.', 420, '/store/table-bali-abstrak.webp', 14)
) as v(code, name, description, price, image, sort)
join public.store_categories c on c.code = 'meja' and c.item_type = 'table'
on conflict (code) do nothing;

update public.store_products set image_path = case code
  when 'meja-bali-klasik' then '/store/table-bali-klasik.webp'
  when 'meja-bali-modern' then '/store/table-bali-modern.webp'
  when 'meja-bali-8bit' then '/store/table-bali-8bit.webp'
  when 'meja-bali-minimal' then '/store/table-bali-minimal.webp'
  when 'meja-bali-abstrak' then '/store/table-bali-abstrak.webp'
end,
  updated_at = now()
where code in ('meja-bali-klasik', 'meja-bali-modern', 'meja-bali-8bit', 'meja-bali-minimal', 'meja-bali-abstrak');

drop function if exists public.get_store_frame_styles();
create function public.get_store_frame_styles()
returns table (item_code text, accent_color text, frame_style text, image_path text)
language sql stable security definer set search_path = '' as $$
  select 'shop-' || p.code, p.accent_color, coalesce(p.frame_style, 'solid'), p.image_path
  from public.store_products p join public.store_categories c on c.id = p.category_id
  where c.item_type = 'frame' and p.accent_color is not null;
$$;
revoke all on function public.get_store_frame_styles() from public;
grant execute on function public.get_store_frame_styles() to anon, authenticated;
