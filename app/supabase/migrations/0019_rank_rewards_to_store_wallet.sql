-- Keep every spendable reward in the Store wallet. RP itself remains rank-only.
alter table public.coin_ledger drop constraint if exists coin_ledger_reason_check;
alter table public.coin_ledger add constraint coin_ledger_reason_check
  check (reason in ('checkin', 'challenge', 'season_reward', 'migration', 'purchase', 'refund', 'spend', 'admin', 'community_share', 'rank_reward'));

create or replace function public.ceki_credit_positive_rank_delta_to_wallet()
returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if new.delta > 0 then
    perform public.ceki_credit_coins(new.user_id, new.delta, 'rank_reward', new.match_id::text);
  end if;
  return new;
end;
$$;

drop trigger if exists rank_point_ledger_award_wallet on public.rank_point_ledger;
create trigger rank_point_ledger_award_wallet
after insert on public.rank_point_ledger
for each row execute function public.ceki_credit_positive_rank_delta_to_wallet();

revoke all on function public.ceki_credit_positive_rank_delta_to_wallet() from public, anon, authenticated;
