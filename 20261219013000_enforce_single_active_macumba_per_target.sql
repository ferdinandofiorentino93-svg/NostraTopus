-- Enforce at most one active Macumba per target user.
-- Preserve the existing activation flow and add target-scoped serialization.

do $migration$
declare
  v_definition text;
  v_old text := $old$
  -- Serializza l'attivazione Macumba per evitare due attivazioni concorrenti
  -- su copie diverse dello stesso inventario.
  if v_item.ability_code = 'macumba' then
    perform pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended(v_user_id::text || ':macumba-activate', 0)
    );
  end if;

  -- Check eligibility BEFORE touching the target's shield or inventory.
  -- A user with an active Macumba cannot spend a second copy against another player.
  if v_item.ability_code = 'macumba' and exists (
    select 1
    from public.user_abilities
    where user_id = v_user_id
      and ability_code = 'macumba'
      and status = 'active'
      and expires_at > pg_catalog.now()
  ) then
    raise exception 'Hai già una Macumba attiva: puoi bersagliare un solo giocatore alla volta.';
  end if;
$old$;
  v_new text := $new$
  -- Serializza sia l'attaccante sia il bersaglio: due attaccanti diversi
  -- non possono applicare contemporaneamente una Macumba alla stessa persona.
  if v_item.ability_code = 'macumba' then
    perform pg_catalog.pg_advisory_xact_lock(
      pg_catalog.hashtextextended(v_user_id::text || ':macumba-activate', 0)
    );
    if p_target_user_id is not null then
      perform pg_catalog.pg_advisory_xact_lock(
        pg_catalog.hashtextextended(p_target_user_id::text || ':macumba-target', 0)
      );
    end if;
  end if;

  -- Verifica entrambi i limiti prima di consumare l'eventuale scudo del bersaglio.
  if v_item.ability_code = 'macumba' then
    if exists (
      select 1
      from public.user_abilities
      where user_id = v_user_id
        and ability_code = 'macumba'
        and status = 'active'
        and expires_at > pg_catalog.now()
    ) then
      raise exception 'Hai già una Macumba attiva: puoi bersagliare un solo giocatore alla volta.';
    end if;

    if exists (
      select 1
      from public.user_abilities
      where target_user_id = p_target_user_id
        and ability_code = 'macumba'
        and status = 'active'
        and expires_at > pg_catalog.now()
    ) then
      raise exception 'Questo Topolone ha già una Macumba attiva. Potrà riceverne un''altra solo dopo la scadenza.';
    end if;
  end if;
$new$;
begin
  select pg_catalog.pg_get_functiondef(
    'private.activate_ability(uuid,uuid,uuid)'::pg_catalog.regprocedure
  )
  into v_definition;

  if v_definition is null then
    raise exception 'Funzione private.activate_ability non trovata.';
  end if;

  if pg_catalog.strpos(v_definition, v_old) = 0 then
    raise exception 'La funzione activate_ability non corrisponde alla versione attesa; migrazione interrotta senza modifiche.';
  end if;

  execute pg_catalog.replace(v_definition, v_old, v_new);
end;
$migration$;

-- Resolve already-existing overlaps by keeping the earliest active Macumba
-- for each target and marking only subsequent copies as used.
with ranked_active_macumbas as (
  select
    id,
    row_number() over (
      partition by target_user_id
      order by activated_at asc nulls last, id asc
    ) as target_rank
  from public.user_abilities
  where ability_code = 'macumba'
    and status = 'active'
    and expires_at > now()
    and target_user_id is not null
)
update public.user_abilities ua
set status = 'used',
    used_at = coalesce(ua.used_at, now()),
    expires_at = null,
    remaining_uses = 0
from ranked_active_macumbas ranked
where ua.id = ranked.id
  and ranked.target_rank > 1;

-- Make the rule visible in Strumentopoli.
update public.ability_catalog
set description = rtrim(description) ||
  ' Un utente può avere una sola Macumba attiva alla volta: ulteriori attacchi vengono respinti fino alla scadenza.'
where code = 'macumba'
  and position('una sola Macumba attiva alla volta' in coalesce(description, '')) = 0;
