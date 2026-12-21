-- Add the Hihuu sound to the in-game soundboard.
insert into public.table_sounds (code, name, sound_path, emoji, is_active, sort_order)
values ('hihuu', 'Hihuu', '/sounds/hihuu.mp3', '😱', true, 11)
on conflict (code) do update
set name = excluded.name,
    sound_path = excluded.sound_path,
    emoji = excluded.emoji,
    is_active = true,
    sort_order = excluded.sort_order,
    updated_at = now();
