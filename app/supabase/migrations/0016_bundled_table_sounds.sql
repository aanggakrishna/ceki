-- Default soundboard sounds now ship with the app under /sounds/*.m4a
-- (client/public/sounds), so they survive redeploys. Files uploaded in /admin
-- still go to /storage/… on the server's disk.
--
-- Existing rows keep their name, emoji, active flag and order; only the file
-- path is pointed at the bundled copy.
insert into public.table_sounds (code, name, sound_path, emoji, is_active, sort_order) values
  ('dar', 'Dar', '/sounds/dar.m4a', null, true, 1),
  ('kentut', 'Kentut', '/sounds/kentut.m4a', null, true, 2),
  ('sus', 'sus', '/sounds/sus.m4a', null, true, 3),
  ('sayalawan', 'Saya Lawan', '/sounds/sayalawan.m4a', null, true, 4),
  ('haha', 'haha', '/sounds/haha.m4a', null, true, 5),
  ('prikitiw', 'prikitiw', '/sounds/prikitiw.m4a', null, true, 6),
  ('woysantai', 'woy santai', '/sounds/woysantai.m4a', null, true, 7),
  ('berisik', 'berisik', '/sounds/berisik.m4a', null, true, 8),
  ('akh', 'akh', '/sounds/akh.m4a', null, true, 9),
  ('ahanime', 'ah anime', '/sounds/ahanime.m4a', null, true, 10)
on conflict (code) do update set sound_path = excluded.sound_path, updated_at = now();
