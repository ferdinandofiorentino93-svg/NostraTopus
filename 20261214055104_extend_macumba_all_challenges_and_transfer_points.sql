
-- Macumba: one penalty unit is transferred as one leaderboard point to its sender.
-- The active Macumba instance is snapshotted when a run/player joins, so expiry
-- during a match does not erase the attacker's entitlement.

alter table public.challenge_runs
  add column if not exists macumba_source_user_id uuid references auth.users(id) on delete set null,
  add column if not exists macumba_ability_id uuid references public.user_abilities(id) on delete set null;

alter table public.challenge_run_answers
  add column if not exists macumba_points_transferred integer not null default 0
    check (macumba_points_transferred >= 0);

alter table public.tokyo_game_players
  add column if not exists macumba_source_user_id uuid references auth.users(id) on delete set null,
  add column if not exists macumba_ability_id uuid references public.user_abilities(id) on delete set null,
  add column if not exists macumba_transfer_awarded boolean not null default false;

alter table public.uno_game_players
  add column if not exists macumba_applied boolean not null default false,
  add column if not exists macumba_source_user_id uuid references auth.users(id) on delete set null,
  add column if not exists macumba_ability_id uuid references public.user_abilities(id) on delete set null,
  add column if not exists macumba_transfer_awarded boolean not null default false;

alter table public.risk_game_players
  add column if not exists macumba_applied boolean not null default false,
  add column if not exists macumba_source_user_id uuid references auth.users(id) on delete set null,
  add column if not exists macumba_ability_id uuid references public.user_abilities(id) on delete set null,
  add column if not exists macumba_transfer_awarded boolean not null default false;

create index if not exists user_abilities_active_macumba_target_idx
  on public.user_abilities(target_user_id, activated_at, id)
  where ability_code = 'macumba' and status = 'active';

create or replace function private.active_macumba_source(p_target_user_id uuid)
returns table(macumba_source_user_id uuid, macumba_ability_id uuid)
language sql
stable
security definer
set search_path = ''
as $function$
  select ua.user_id, ua.id
  from public.user_abilities ua
  where ua.target_user_id = p_target_user_id
    and ua.ability_code = 'macumba'
    and ua.status = 'active'
    and ua.expires_at > now()
  -- Macumba does not stack: when several active attacks target one player,
  -- the oldest active instance owns the single penalty stream.
  order by ua.activated_at asc nulls last, ua.purchased_at asc, ua.id asc
  limit 1;
$function$;

revoke all on function private.active_macumba_source(uuid) from public, anon, authenticated;

create or replace function private.transfer_macumba_point(
  p_source_user_id uuid,
  p_target_user_id uuid,
  p_ability_id uuid,
  p_context text
)
returns boolean
language plpgsql
security definer
set search_path = ''
as $function$
begin
  if p_source_user_id is null
     or p_target_user_id is null
     or p_ability_id is null
     or p_source_user_id = p_target_user_id then
    return false;
  end if;

  -- Ensure the sender has a leaderboard row so the bonus trigger can apply it.
  insert into public.leaderboard(user_id, username, total_points, graded_answers)
  select
    p.id,
    coalesce(nullif(p.username, ''), nullif(p.display_name, ''), 'Topolone'),
    0,
    0
  from public.profiles p
  where p.id = p_source_user_id
  on conflict (user_id) do nothing;

  insert into public.bonus_adjustments(user_id, points, note, created_by)
  values (
    p_source_user_id,
    1,
    'Macumba: +1 punto trasferito per una penalità applicata a un altro Topolone (' ||
      coalesce(nullif(p_context, ''), 'Sfida') || ').',
    p_source_user_id
  );

  insert into public.ability_effect_log(
    ability_code, ability_instance_id, source_user_id, target_user_id, points_removed
  )
  values ('macumba', p_ability_id, p_source_user_id, p_target_user_id, 1);

  return true;
end;
$function$;

revoke all on function private.transfer_macumba_point(uuid, uuid, uuid, text)
  from public, anon, authenticated;

-- Snapshot the sender/ability at the start of every timed quiz run.
create or replace function private.capture_challenge_run_macumba()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  new.macumba_source_user_id := null;
  new.macumba_ability_id := null;
  if new.user_id is null then
    new.macumba_applied := false;
    return new;
  end if;

  select m.macumba_source_user_id, m.macumba_ability_id
  into new.macumba_source_user_id, new.macumba_ability_id
  from private.active_macumba_source(new.user_id) m;

  new.macumba_applied := new.macumba_source_user_id is not null;
  return new;
end;
$function$;

revoke all on function private.capture_challenge_run_macumba() from public, anon, authenticated;
drop trigger if exists capture_challenge_run_macumba on public.challenge_runs;
create trigger capture_challenge_run_macumba
before insert on public.challenge_runs
for each row execute function private.capture_challenge_run_macumba();

-- Each quiz answer has a one-point Macumba penalty relative to normal scoring.
-- Award that exact point to the sender in the same transaction as the answer.
create or replace function private.transfer_macumba_challenge_answer()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_run public.challenge_runs%rowtype;
begin
  select * into v_run
  from public.challenge_runs
  where id = new.run_id
  for update;

  if found
     and v_run.macumba_applied
     and v_run.macumba_source_user_id is not null
     and v_run.macumba_ability_id is not null then
    if private.transfer_macumba_point(
      v_run.macumba_source_user_id,
      v_run.user_id,
      v_run.macumba_ability_id,
      'Sfida a quiz'
    ) then
      new.macumba_points_transferred := 1;
    end if;
  end if;

  return new;
end;
$function$;

revoke all on function private.transfer_macumba_challenge_answer() from public, anon, authenticated;
drop trigger if exists transfer_macumba_challenge_answer on public.challenge_run_answers;
create trigger transfer_macumba_challenge_answer
before insert on public.challenge_run_answers
for each row execute function private.transfer_macumba_challenge_answer();

-- Tokyo keeps its existing one-life starting penalty. The sender receives one
-- leaderboard point when the room actually starts, not when it is merely opened.
create or replace function private.capture_tokyo_macumba()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  new.macumba_source_user_id := null;
  new.macumba_ability_id := null;
  new.macumba_transfer_awarded := false;

  if new.user_id is null then
    new.macumba_applied := false;
    return new;
  end if;

  select m.macumba_source_user_id, m.macumba_ability_id
  into new.macumba_source_user_id, new.macumba_ability_id
  from private.active_macumba_source(new.user_id) m;

  new.macumba_applied := new.macumba_source_user_id is not null;
  new.lives := case when new.macumba_applied then 4 else 5 end;
  return new;
end;
$function$;

revoke all on function private.capture_tokyo_macumba() from public, anon, authenticated;
drop trigger if exists capture_tokyo_macumba on public.tokyo_game_players;
create trigger capture_tokyo_macumba
before insert on public.tokyo_game_players
for each row execute function private.capture_tokyo_macumba();

create or replace function private.award_tokyo_macumba_on_start()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_player record;
begin
  if old.status <> 'open' or new.status <> 'active' then
    return new;
  end if;

  for v_player in
    select p.game_id, p.user_id, p.macumba_source_user_id, p.macumba_ability_id
    from public.tokyo_game_players p
    where p.game_id = new.id
      and p.macumba_applied
      and not p.macumba_transfer_awarded
      and p.user_id is not null
    order by p.seat
    for update
  loop
    if private.transfer_macumba_point(
      v_player.macumba_source_user_id,
      v_player.user_id,
      v_player.macumba_ability_id,
      'Tokyo: vita iniziale sottratta'
    ) then
      update public.tokyo_game_players
      set macumba_transfer_awarded = true
      where game_id = v_player.game_id and user_id = v_player.user_id;
    end if;
  end loop;

  return new;
end;
$function$;

revoke all on function private.award_tokyo_macumba_on_start() from public, anon, authenticated;
drop trigger if exists award_tokyo_macumba_on_start on public.tokyo_games;
create trigger award_tokyo_macumba_on_start
after update of status on public.tokyo_games
for each row
when (old.status = 'open' and new.status = 'active')
execute function private.award_tokyo_macumba_on_start();

-- UNO: a Macumba target draws one extra card at game start; its sender earns one point.
create or replace function private.capture_uno_macumba()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  new.macumba_source_user_id := null;
  new.macumba_ability_id := null;
  new.macumba_transfer_awarded := false;
  new.macumba_applied := false;

  if new.user_id is null or new.is_bot then
    return new;
  end if;

  select m.macumba_source_user_id, m.macumba_ability_id
  into new.macumba_source_user_id, new.macumba_ability_id
  from private.active_macumba_source(new.user_id) m;

  new.macumba_applied := new.macumba_source_user_id is not null;
  return new;
end;
$function$;

revoke all on function private.capture_uno_macumba() from public, anon, authenticated;
drop trigger if exists capture_uno_macumba on public.uno_game_players;
create trigger capture_uno_macumba
before insert on public.uno_game_players
for each row execute function private.capture_uno_macumba();

create or replace function private.apply_uno_macumba_on_start()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_player record;
  v_draw_pile jsonb;
  v_card jsonb;
begin
  if old.status <> 'open' or new.status <> 'active' then
    return new;
  end if;

  for v_player in
    select p.id, p.game_id, p.user_id, p.macumba_source_user_id, p.macumba_ability_id
    from public.uno_game_players p
    where p.game_id = new.id
      and p.macumba_applied
      and not p.macumba_transfer_awarded
      and p.user_id is not null
      and not p.is_bot
    order by p.seat
    for update
  loop
    select g.draw_pile into v_draw_pile
    from public.uno_games g
    where g.id = new.id
    for update;

    if jsonb_array_length(coalesce(v_draw_pile, '[]'::jsonb)) > 0 then
      v_card := v_draw_pile -> 0;

      update public.uno_games
      set draw_pile = v_draw_pile - 0
      where id = new.id;

      update public.uno_game_players
      set hand = hand || jsonb_build_array(v_card),
          macumba_transfer_awarded = true
      where id = v_player.id;

      perform private.transfer_macumba_point(
        v_player.macumba_source_user_id,
        v_player.user_id,
        v_player.macumba_ability_id,
        'UNO: carta iniziale aggiuntiva'
      );
    end if;
  end loop;

  return new;
end;
$function$;

revoke all on function private.apply_uno_macumba_on_start() from public, anon, authenticated;
drop trigger if exists apply_uno_macumba_on_start on public.uno_games;
create trigger apply_uno_macumba_on_start
after update of status on public.uno_games
for each row
when (old.status = 'open' and new.status = 'active')
execute function private.apply_uno_macumba_on_start();

-- Risiko: one reinforcement is removed on the target's first turn. This also
-- covers players who are not the creator and therefore do not play first.
create or replace function private.capture_risk_macumba()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
begin
  new.macumba_source_user_id := null;
  new.macumba_ability_id := null;
  new.macumba_transfer_awarded := false;
  new.macumba_applied := false;

  if new.user_id is null or new.is_bot then
    return new;
  end if;

  select m.macumba_source_user_id, m.macumba_ability_id
  into new.macumba_source_user_id, new.macumba_ability_id
  from private.active_macumba_source(new.user_id) m;

  new.macumba_applied := new.macumba_source_user_id is not null;
  return new;
end;
$function$;

revoke all on function private.capture_risk_macumba() from public, anon, authenticated;
drop trigger if exists capture_risk_macumba on public.risk_game_players;
create trigger capture_risk_macumba
before insert on public.risk_game_players
for each row execute function private.capture_risk_macumba();

create or replace function private.apply_risk_macumba_first_turn()
returns trigger
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_player record;
begin
  if new.status <> 'active' then
    return new;
  end if;

  if not (
    old.status is distinct from new.status
    or old.current_seat is distinct from new.current_seat
  ) then
    return new;
  end if;

  for v_player in
    select p.id, p.game_id, p.user_id, p.macumba_source_user_id, p.macumba_ability_id
    from public.risk_game_players p
    where p.game_id = new.id
      and p.seat = new.current_seat
      and p.macumba_applied
      and not p.macumba_transfer_awarded
      and p.user_id is not null
      and not p.is_bot
    for update
  loop
    update public.risk_games
    set reinforcements_remaining = greatest(0, reinforcements_remaining - 1)
    where id = new.id;

    update public.risk_game_players
    set macumba_transfer_awarded = true
    where id = v_player.id;

    perform private.transfer_macumba_point(
      v_player.macumba_source_user_id,
      v_player.user_id,
      v_player.macumba_ability_id,
      'Risiko: rinforzo sottratto al primo turno'
    );
  end loop;

  return new;
end;
$function$;

revoke all on function private.apply_risk_macumba_first_turn() from public, anon, authenticated;
drop trigger if exists apply_risk_macumba_first_turn on public.risk_games;
create trigger apply_risk_macumba_first_turn
after update of status, current_seat on public.risk_games
for each row
when (new.status = 'active')
execute function private.apply_risk_macumba_first_turn();

update public.ability_catalog
set description =
  'Maledizione anonima della durata di un mese. Sfide da 90 secondi: ogni risposta vale un punto in meno. Tokyo: una vita iniziale in meno. UNO: una carta iniziale in più. Risiko: un rinforzo in meno al primo turno. Ogni punto o unità sottratta al bersaglio trasferisce un punto classifica a chi ha lanciato Macumba.'
where code = 'macumba';

create or replace function private.notify_ability_attack(
  p_target_user_id uuid,
  p_ability_code text,
  p_blocked boolean default false
)
returns void
language plpgsql
security definer
set search_path = ''
as $function$
declare
  v_ability_name text;
  v_title text;
  v_body text;
begin
  if p_target_user_id is null then return; end if;

  v_ability_name := case p_ability_code
    when 'macumba' then 'Macumba'
    when 'stalking' then 'Stalking'
    when 'smarmellata' then 'Smarmellata'
    when 'sbugbata_finale' then 'Sbugbata finale'
    else null
  end;
  if v_ability_name is null then return; end if;

  if p_blocked then
    v_title := 'IL TUO SCUDO HA RESPINTO UN ATTACCO';
    v_body := 'Qualcuno ha tentato di usare ' || v_ability_name ||
      ' contro di te, ma la tua protezione Non è dignitoso ha respinto l’effetto. ' ||
      'Nessun effetto applicato. L’identità resta nell’ombra.';
  else
    v_title := 'QUESTO STRUMENTOPOLO È STATO USATO CONTRO DI TE';
    v_body := case p_ability_code
      when 'macumba' then
        'Strumento utilizzato: Macumba. Per un mese, nelle Sfide da 90 secondi perdi un punto per ogni risposta; a Tokyo inizi con una vita in meno, a UNO con una carta in più e a Risiko con un rinforzo in meno al primo turno. Ogni penalità trasferisce un punto classifica a chi ha lanciato Macumba. ' ||
        'Non cercare il colpevole: l’identità resta nell’ombra.'
      when 'stalking' then
        'Strumento utilizzato: Stalking. Qualcuno ha frugato tra le tue previsioni. ' ||
        'L’identità resta nell’ombra.'
      when 'smarmellata' then
        'Strumento utilizzato: Smarmellata. Una tua puntata è stata annullata e rimborsata; ' ||
        'la scommessa resta aperta per gli altri. Chi ha mosso il colpo resta nell’ombra.'
      when 'sbugbata_finale' then
        'Strumento utilizzato: Sbugbata finale. I tuoi punti totali sono stati dimezzati. ' ||
        'Il mittente resta anonimo.'
      else
        'Strumento utilizzato: ' || v_ability_name || '. L’identità resta nell’ombra.'
    end;
  end if;

  insert into public.user_notifications(
    user_id, notification_type, title, body, reference_type, reference_id
  )
  values (
    p_target_user_id, 'ability_attack', v_title, v_body,
    'ability_attack', gen_random_uuid()
  );
end;
$function$;

revoke all on function private.notify_ability_attack(uuid, text, boolean)
  from public, anon, authenticated;
