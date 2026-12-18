alter table public.bingo_rounds
  alter column prize_distribution set default '{"2":2,"3":3,"4":5,"5":10,"6":80}'::jsonb;

CREATE OR REPLACE FUNCTION public.admin_create_bingo_round(p_title text, p_draw_at timestamp with time zone, p_ticket_cost integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'private'
AS $function$
declare
  v_user_id uuid := auth.uid();
  v_number_pool jsonb;
  v_carryover integer;
  v_round public.bingo_rounds%rowtype;
begin
  if v_user_id is null or not exists (
    select 1 from public.profiles p where p.id = v_user_id and p.role = 'admin'
  ) then
    raise exception 'Solo l’amministratore può programmare un Bingo.'
      using errcode = '42501';
  end if;

  if p_draw_at is null or p_draw_at < now() + interval '2 minutes' then
    raise exception 'Imposta una data e un orario almeno due minuti nel futuro.';
  end if;

  if p_ticket_cost is null or p_ticket_cost < 1 or p_ticket_cost > 10000 then
    raise exception 'La quota di partecipazione deve essere compresa tra 1 e 10.000 punti.';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('nostratopus:bingo:active-round', 0));

  if exists (select 1 from public.bingo_rounds r where r.status = 'open') then
    raise exception 'Esiste già un Bingo con iscrizioni aperte. Chiudilo o annullalo prima di crearne un altro.';
  end if;

  v_number_pool := private.build_bingo_number_pool();
  if jsonb_array_length(v_number_pool) < 6 then
    raise exception 'Servono almeno sei carte numerate tra Omega, Profetica, CMP e Dignitosa.';
  end if;

  select s.carryover_balance into v_carryover
  from public.bingo_settings s
  where s.singleton = true
  for update;

  insert into public.bingo_rounds(
    title, status, draw_at, ticket_cost, number_pool,
    prize_distribution, carryover_in, created_by
  )
  values (
    coalesce(nullif(pg_catalog.btrim(p_title), ''), 'Bingo NostraTopus'),
    'open',
    p_draw_at,
    p_ticket_cost,
    v_number_pool,
    '{"2":2,"3":3,"4":5,"5":10,"6":80}'::jsonb,
    coalesce(v_carryover, 0),
    v_user_id
  )
  returning * into v_round;

  return jsonb_build_object(
    'id', v_round.id,
    'title', v_round.title,
    'status', v_round.status,
    'draw_at', v_round.draw_at,
    'ticket_cost', v_round.ticket_cost,
    'carryover_in', v_round.carryover_in,
    'number_pool', v_round.number_pool,
    'prize_distribution', v_round.prize_distribution
  );
end;
$function$
;

create or replace function private.finalize_bingo_round(p_round_id uuid)
returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_round public.bingo_rounds%rowtype;
  v_drawn_numbers smallint[];
  v_ticket_pool integer;
  v_pool_total integer;
  v_highest_tier integer;
  v_distributed integer;
  v_entry record;
  v_award record;
  v_message text;
begin
  select * into v_round
  from public.bingo_rounds r
  where r.id = p_round_id
    and r.status = 'open'
    and r.draw_at <= pg_catalog.now()
  for update;

  if not found then
    return false;
  end if;

  v_drawn_numbers := private.draw_bingo_numbers(v_round.number_pool);

  select coalesce(sum(e.ticket_cost), 0)::integer
    into v_ticket_pool
  from public.bingo_entries e
  where e.round_id = p_round_id;

  v_pool_total := v_ticket_pool + v_round.carryover_in;

  select max(h.match_count)::integer into v_highest_tier
  from (
    select
      e.id,
      (
        select count(*)::integer
        from pg_catalog.unnest(e.selected_numbers) as selected(number)
        where selected.number = any(v_drawn_numbers)
      ) as match_count
    from public.bingo_entries e
    where e.round_id = p_round_id
  ) as h
  where h.match_count >= 2;

  if v_highest_tier is null then
    update public.bingo_settings
    set carryover_balance = v_pool_total,
        updated_at = pg_catalog.now()
    where singleton = true;
  else
    update public.bingo_settings
    set carryover_balance = 0,
        updated_at = pg_catalog.now()
    where singleton = true;

    with hits as (
      select
        e.id,
        e.user_id,
        e.created_at,
        (
          select count(*)::integer
          from pg_catalog.unnest(e.selected_numbers) as selected(number)
          where selected.number = any(v_drawn_numbers)
        ) as match_count
      from public.bingo_entries e
      where e.round_id = p_round_id
    ),
    tier_stats as (
      select
        tiers.tier,
        count(h.id)::integer as winner_count,
        pg_catalog.floor(
          v_pool_total * case tiers.tier
            when 2 then 2
            when 3 then 3
            when 4 then 5
            when 5 then 10
            when 6 then 80
          end / 100.0
        )::integer as base_amount
      from unnest(array[2,3,4,5,6]) as tiers(tier)
      left join hits h on h.match_count = tiers.tier
      group by tiers.tier
    ),
    paid_base as (
      select
        tier,
        case when winner_count > 0 then base_amount else 0 end as allocated
      from tier_stats
    ),
    leftover as (
      select (v_pool_total - coalesce(sum(allocated), 0))::integer as amount
      from paid_base
    ),
    tier_pools as (
      select
        p.tier,
        p.allocated
          + case when p.tier = v_highest_tier then l.amount else 0 end as tier_amount
      from paid_base p
      cross join leftover l
    ),
    ranked_winners as (
      select
        h.id,
        h.user_id,
        h.match_count,
        tp.tier_amount,
        count(*) over (partition by h.match_count)::integer as winner_count,
        row_number() over (
          partition by h.match_count
          order by h.created_at, h.id
        )::integer as winner_order
      from hits h
      join tier_pools tp on tp.tier = h.match_count
      where h.match_count between 2 and 6
    ),
    final_awards as (
      select
        id as entry_id,
        user_id,
        match_count,
        case match_count
          when 2 then 'ambo'
          when 3 then 'terna'
          when 4 then 'quaterna'
          when 5 then 'cinquina'
          when 6 then 'tombola'
        end as prize_tier,
        (
          tier_amount / winner_count
          + case
              when winner_order <= pg_catalog.mod(tier_amount, winner_count) then 1
              else 0
            end
        )::integer as prize_points
      from ranked_winners
    )
    insert into public.bingo_awards(
      round_id, entry_id, user_id, match_count, prize_tier, prize_points
    )
    select
      p_round_id, entry_id, user_id, match_count, prize_tier, prize_points
    from final_awards;

    for v_award in
      select a.user_id, a.match_count, a.prize_tier, a.prize_points, r.title
      from public.bingo_awards a
      join public.bingo_rounds r on r.id = a.round_id
      where a.round_id = p_round_id
    loop
      if v_award.prize_points > 0 then
        insert into public.bet_wallets(user_id, balance)
        values (v_award.user_id, 0)
        on conflict (user_id) do nothing;

        update public.bet_wallets
        set balance = balance + v_award.prize_points,
            updated_at = pg_catalog.now()
        where user_id = v_award.user_id;

        insert into public.bet_transactions(user_id, amount, transaction_type, note)
        values (
          v_award.user_id,
          v_award.prize_points,
          'bingo_prize',
          'Premio ' || v_award.prize_tier || ' · ' || v_award.title
        );
      end if;
    end loop;
  end if;

  select coalesce(sum(a.prize_points), 0)::integer
    into v_distributed
  from public.bingo_awards a
  where a.round_id = p_round_id;

  update public.bingo_rounds
  set status = 'drawn',
      drawn_numbers = v_drawn_numbers,
      drawn_at = pg_catalog.now(),
      pool_total = v_pool_total,
      distributed_points = v_distributed,
      rollover_out = case when v_highest_tier is null then v_pool_total else 0 end
  where id = p_round_id;

  for v_entry in
    select e.user_id, a.match_count, a.prize_tier, a.prize_points
    from public.bingo_entries e
    left join public.bingo_awards a
      on a.round_id = e.round_id and a.entry_id = e.id
    where e.round_id = p_round_id
  loop
    if v_entry.match_count is null then
      v_message := 'Numeri estratti: ' || pg_catalog.array_to_string(v_drawn_numbers, ', ') ||
        '. Questa volta non hai centrato l’ambo. Il montepremi senza vincitori viene riportato al prossimo Bingo.';
    else
      v_message := 'Numeri estratti: ' || pg_catalog.array_to_string(v_drawn_numbers, ', ') ||
        '. Hai fatto ' || v_entry.prize_tier || ' (' || v_entry.match_count ||
        ' numeri) e hai ricevuto ' || v_entry.prize_points || ' punti.';
    end if;

    insert into public.user_notifications(
      user_id, notification_type, title, body, reference_type, reference_id
    )
    values (
      v_entry.user_id,
      'bingo_result',
      'BINGO · ESTRAZIONE COMPLETATA',
      v_message,
      'bingo',
      p_round_id
    );
  end loop;

  return true;
end;
$function$;

