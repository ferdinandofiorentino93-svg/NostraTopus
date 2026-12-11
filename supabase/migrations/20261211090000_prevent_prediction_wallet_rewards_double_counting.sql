-- Evita che i premi previsione, già conteggiati nel punteggio risposte,
-- vengano aggiunti una seconda volta alla classifica attraverso il portafoglio.
create or replace function private.sync_prediction_wallet_reward_to_leaderboard()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if tg_op = 'INSERT' then
    if new.transaction_type = 'payout'
       and new.note like 'Premio previsioni %' then
      update public.leaderboard
      set total_points = total_points - coalesce(new.amount, 0)
      where user_id = new.user_id;
    end if;
    return new;

  elsif tg_op = 'DELETE' then
    if old.transaction_type = 'payout'
       and old.note like 'Premio previsioni %' then
      update public.leaderboard
      set total_points = total_points + coalesce(old.amount, 0)
      where user_id = old.user_id;
    end if;
    return old;

  else
    if old.transaction_type = 'payout'
       and old.note like 'Premio previsioni %' then
      update public.leaderboard
      set total_points = total_points + coalesce(old.amount, 0)
      where user_id = old.user_id;
    end if;

    if new.transaction_type = 'payout'
       and new.note like 'Premio previsioni %' then
      update public.leaderboard
      set total_points = total_points - coalesce(new.amount, 0)
      where user_id = new.user_id;
    end if;
    return new;
  end if;
end;
$function$;

drop trigger if exists sync_prediction_wallet_reward_to_leaderboard on public.bet_transactions;
create trigger sync_prediction_wallet_reward_to_leaderboard
after insert or update or delete on public.bet_transactions
for each row
execute function private.sync_prediction_wallet_reward_to_leaderboard();

-- Correzione una tantum dei premi previsione già aggiunti due volte.
update public.leaderboard l
set total_points = l.total_points - coalesce((
  select sum(t.amount)
  from public.bet_transactions t
  where t.user_id = l.user_id
    and t.transaction_type = 'payout'
    and t.note like 'Premio previsioni %'
), 0);
