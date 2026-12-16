-- Remove the old check first, since some rows may already use the newer UI IDs.
alter table public.profiles
  drop constraint if exists profiles_avatar_style_check;

-- Keep persisted avatar IDs aligned with the DiceBear styles exposed in the UI.
-- Earlier builds used the shorter names "lorelei" and "bottts".
update public.profiles
set avatar_style = case avatar_style
  when 'lorelei' then 'lorelei-neutral'
  when 'bottts' then 'bottts-neutral'
  else avatar_style
end
where avatar_style in ('lorelei', 'bottts');

alter table public.profiles
  alter column avatar_style set default 'lorelei-neutral';

alter table public.profiles
  add constraint profiles_avatar_style_check
  check (avatar_style in ('lorelei-neutral', 'bottts-neutral', 'adventurer-neutral', 'fun-emoji'));
