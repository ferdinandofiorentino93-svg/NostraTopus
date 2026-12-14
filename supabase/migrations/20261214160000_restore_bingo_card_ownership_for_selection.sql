
create or replace function public.get_bingo_state()
returns jsonb
language plpgsql
security definer
set search_path to 'pg_catalog', 'public'
as $function$
declare
  v_user_id uuid := auth.uid();
  v_is_admin boolean := false;
  v_wallet_balance integer := 0;
  v_carryover integer := 0;
  v_current_round jsonb := null;
  v_history jsonb := '[]'::jsonb;
begin
  if v_user_id is null then
    raise exception 'Devi accedere per visualizzare il Bingo.'
      using errcode = '42501';
  end if;

  select coalesce(p.role = 'admin', false)
    into v_is_admin
  from public.profiles p
  where p.id = v_user_id;

  select coalesce(w.balance, 0)
    into v_wallet_balance
  from public.bet_wallets w
  where w.user_id = v_user_id;

  select coalesce(s.carryover_balance, 0)
    into v_carryover
  from public.bingo_settings s
  where s.singleton = true;

  select pg_catalog.jsonb_build_object(
    'id', r.id,
    'title', r.title,
    'status', r.status,
    'draw_at', r.draw_at,
    'ticket_cost', r.ticket_cost,
    'number_pool', r.number_pool,
    'my_available_numbers', coalesce(
      (
        select pg_catalog.jsonb_agg(owned.public_number order by owned.public_number)
        from (
          select distinct c.public_number
          from public.user_collectible_cards uc
          join public.collectible_cards c on c.id = uc.card_id
          where uc.user_id = v_user_id
            and uc.quantity > 0
            and c.public_number between 1 and 90
        ) as owned
      ),
      '[]'::jsonb
    ),
    'prize_distribution', r.prize_distribution,
    'carryover_in', r.carryover_in,
    'pool_total_estimate',
      r.carryover_in + coalesce((select sum(e.ticket_cost) from public.bingo_entries e where e.round_id = r.id), 0),
    'entry_count',
      (select count(*) from public.bingo_entries e where e.round_id = r.id),
    'my_entry',
      (select pg_catalog.jsonb_build_object(
        'id', e.id,
        'selected_numbers', e.selected_numbers,
        'ticket_cost', e.ticket_cost,
        'created_at', e.created_at,
        'updated_at', e.updated_at
      ) from public.bingo_entries e where e.round_id = r.id and e.user_id = v_user_id),
    'admin_entries',
      case when v_is_admin then (
        select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
          'user_id', e.user_id,
          'username', coalesce(nullif(p.username, ''), p.display_name, 'Topolone'),
          'selected_numbers', e.selected_numbers,
          'ticket_cost', e.ticket_cost,
          'created_at', e.created_at
        ) order by e.created_at), '[]'::jsonb)
        from public.bingo_entries e
        join public.profiles p on p.id = e.user_id
        where e.round_id = r.id
      ) else null end
  )
  into v_current_round
  from public.bingo_rounds r
  where r.status = 'open'
  order by r.created_at desc
  limit 1;

  if v_current_round is not null then
    v_carryover := 0;
  end if;

  select coalesce(pg_catalog.jsonb_agg(round_json order by drawn_at desc), '[]'::jsonb)
    into v_history
  from (
    select
      r.drawn_at,
      pg_catalog.jsonb_build_object(
        'id', r.id,
        'title', r.title,
        'status', r.status,
        'draw_at', r.draw_at,
        'drawn_at', r.drawn_at,
        'drawn_numbers', r.drawn_numbers,
        'pool_total', r.pool_total,
        'distributed_points', r.distributed_points,
        'rollover_out', r.rollover_out,
        'awards', (
          select coalesce(pg_catalog.jsonb_agg(pg_catalog.jsonb_build_object(
            'username', coalesce(nullif(p.username, ''), p.display_name, 'Topolone'),
            'match_count', a.match_count,
            'prize_tier', a.prize_tier,
            'prize_points', a.prize_points
          ) order by a.match_count desc, a.prize_points desc), '[]'::jsonb)
          from public.bingo_awards a
          join public.profiles p on p.id = a.user_id
          where a.round_id = r.id
        )
      ) as round_json
    from public.bingo_rounds r
    where r.status in ('drawn','cancelled')
    order by r.drawn_at desc nulls last, r.created_at desc
    limit 10
  ) as history_rows;

  return pg_catalog.jsonb_build_object(
    'is_admin', v_is_admin,
    'wallet_balance', v_wallet_balance,
    'carryover_balance', v_carryover,
    'current_round', v_current_round,
    'history', v_history
  );
end;
$function$;

create or replace function public.join_bingo_round(p_round_id uuid, p_numbers smallint[])
returns jsonb
language plpgsql
security definer
set search_path to 'pg_catalog', 'public'
as $function$
declare
  v_user_id uuid := auth.uid();
  v_round public.bingo_rounds%rowtype;
  v_existing public.bingo_entries%rowtype;
  v_valid_count integer;
  v_owned_count integer;
  v_balance integer;
  v_entry public.bingo_entries%rowtype;
  v_is_update boolean := false;
  v_pool_total integer;
begin
  if v_user_id is null then
    raise exception 'Devi accedere per partecipare al Bingo.'
      using errcode = '42501';
  end if;

  if p_numbers is null or cardinality(p_numbers) <> 6
     or (select count(distinct n) from unnest(p_numbers) as selected(n)) <> 6 then
    raise exception 'Scegli esattamente sei numeri diversi.';
  end if;

  if exists (select 1 from unnest(p_numbers) as selected(n) where n < 1 or n > 90) then
    raise exception 'Il Bingo usa soltanto numeri da 1 a 90.';
  end if;

  select * into v_round
  from public.bingo_rounds r
  where r.id = p_round_id
  for update;

  if not found or v_round.status <> 'open' then
    raise exception 'Questo Bingo non accetta più partecipazioni.';
  end if;

  if now() >= v_round.draw_at then
    raise exception 'Il tempo per scegliere i numeri è terminato.';
  end if;

  select count(*) into v_valid_count
  from jsonb_array_elements(v_round.number_pool) as pool(value)
  where (pool.value->>'number')::smallint = any(p_numbers);

  if v_valid_count <> 6 then
    raise exception 'Uno o più numeri scelti non appartengono al catalogo ammesso per questa estrazione.';
  end if;

  select count(distinct c.public_number)::integer
    into v_owned_count
  from public.user_collectible_cards uc
  join public.collectible_cards c on c.id = uc.card_id
  where uc.user_id = v_user_id
    and uc.quantity > 0
    and c.public_number = any(p_numbers)
    and c.public_number between 1 and 90;

  if v_owned_count <> 6 then
    raise exception 'Puoi scegliere soltanto numeri corrispondenti a carte numerate che possiedi.';
  end if;

  select * into v_existing
  from public.bingo_entries e
  where e.round_id = p_round_id and e.user_id = v_user_id
  for update;

  if found then
    update public.bingo_entries
    set selected_numbers = p_numbers,
        updated_at = now()
    where id = v_existing.id
    returning * into v_entry;
    v_is_update := true;
  else
    select w.balance into v_balance
    from public.bet_wallets w
    where w.user_id = v_user_id
    for update;

    if not found then
      raise exception 'Portafoglio punti non trovato.';
    end if;
    if v_balance < v_round.ticket_cost then
      raise exception 'Non hai punti sufficienti per partecipare al Bingo.';
    end if;

    update public.bet_wallets
    set balance = balance - v_round.ticket_cost,
        updated_at = now()
    where user_id = v_user_id;

    insert into public.bet_transactions(user_id, amount, transaction_type, note)
    values (
      v_user_id,
      -v_round.ticket_cost,
      'bingo_entry',
      'Quota di partecipazione: ' || v_round.title
    );

    insert into public.bingo_entries(round_id, user_id, selected_numbers, ticket_cost)
    values (p_round_id, v_user_id, p_numbers, v_round.ticket_cost)
    returning * into v_entry;
  end if;

  select coalesce(sum(e.ticket_cost), 0) + v_round.carryover_in
    into v_pool_total
  from public.bingo_entries e
  where e.round_id = p_round_id;

  select balance into v_balance from public.bet_wallets where user_id = v_user_id;

  return jsonb_build_object(
    'entry_id', v_entry.id,
    'selected_numbers', v_entry.selected_numbers,
    'ticket_cost', v_entry.ticket_cost,
    'updated_selection', v_is_update,
    'wallet_balance', v_balance,
    'pool_total', v_pool_total
  );
end;
$function$;
