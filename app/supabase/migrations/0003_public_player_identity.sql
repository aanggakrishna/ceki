-- Give each player a private-account-independent public identity.
alter table public.profiles add column if not exists player_code text;

create or replace function public.generate_player_code()
returns text
language plpgsql
volatile
security definer
set search_path = ''
as $$
declare
  candidate text;
begin
  loop
    candidate := 'CEKI-' || upper(substr(replace(pg_catalog.gen_random_uuid()::text, '-', ''), 1, 8));
    if not exists (select 1 from public.profiles where player_code = candidate) then
      return candidate;
    end if;
  end loop;
end;
$$;

update public.profiles set player_code = public.generate_player_code() where player_code is null;
alter table public.profiles alter column player_code set default public.generate_player_code();
alter table public.profiles alter column player_code set not null;
create unique index if not exists profiles_player_code_key on public.profiles (player_code);

revoke all on public.profiles from anon, public;
grant select, update on public.profiles to authenticated;
revoke all on function public.generate_player_code() from public, anon, authenticated;
