create table if not exists private.collectible_pack_action_blocks (
  user_id uuid not null references public.profiles(id) on delete cascade,
  action_key text not null,
  blocked_until timestamptz not null,
  internal_reason text not null,
  created_at timestamptz not null default pg_catalog.now(),
  primary key (user_id, action_key)
);

alter table private.collectible_pack_action_blocks enable row level security;
revoke all on table private.collectible_pack_action_blocks from public, anon, authenticated;

do $migration$
declare
  v_def text;
  v_anchor text;
  v_replacement text;
begin
  -- Apply a per-player, Rome-local daily ceiling to the actual number of
  -- duplicate cards burned. The existing advisory transaction lock makes
  -- this ledger-based check safe against concurrent burn requests.
  v_def := pg_catalog.pg_get_functiondef(
    'public.burn_collectible_duplicates(uuid,integer)'::regprocedure
  );

  v_anchor := '  perform pg_advisory_xact_lock(913202612, 1);';
  if pg_catalog.strpos(v_def, v_anchor) = 0 then
    raise exception 'Could not locate burn function lock anchor; migration aborted.';
  end if;

  v_replacement := v_anchor || E'\n\n' ||
    '  select coalesce(sum(' ||
    '(pg_catalog.regexp_match(t.note, ' ||
    '''^Conversione di ([0-9]+) doppioni di''))[1]::integer' ||
    '), 0)::integer' || E'\n' ||
    '    into v_burned_today' || E'\n' ||
    '  from public.bet_transactions t' || E'\n' ||
    '  where t.user_id = v_user_id' || E'\n' ||
    '    and t.transaction_type = ''card_burn''' || E'\n' ||
    '    and t.created_at >= (' ||
    '((pg_catalog.now() at time zone ''Europe/Rome'')::date)::timestamp' ||
    ' at time zone ''Europe/Rome'');' || E'\n\n' ||
    '  if v_burned_today + p_quantity > 30 then' || E'\n' ||
    '    raise exception ''Hai raggiunto il limite giornaliero di 30 carte bruciate.'' ' ||
    'using errcode = ''P0001'';' || E'\n' ||
    '  end if;';

  v_def := pg_catalog.replace(v_def, v_anchor, v_replacement);

  v_anchor := '  v_reserved integer;';
  if pg_catalog.strpos(v_def, v_anchor) = 0 then
    raise exception 'Could not locate burn declaration anchor; migration aborted.';
  end if;
  v_def := pg_catalog.replace(
    v_def,
    v_anchor,
    v_anchor || E'\n  v_burned_today integer := 0;'
  );

  execute v_def;

  v_anchor :=
    '  if not exists (' || E'\n' ||
    '    select 1 from public.profiles p where p.id = v_user_id' || E'\n' ||
    '  ) then' || E'\n' ||
    '    raise exception ''Profilo giocatore non trovato.''' || E'\n' ||
    '      using errcode = ''42501'';' || E'\n' ||
    '  end if;';

  v_replacement := v_anchor || E'\n\n' ||
    '  if exists (' || E'\n' ||
    '    select 1 from private.collectible_pack_action_blocks b' || E'\n' ||
    '    where b.user_id = v_user_id' || E'\n' ||
    '      and b.action_key = ''collectible_pack_open''' || E'\n' ||
    '      and b.blocked_until > pg_catalog.now()' || E'\n' ||
    '  ) then' || E'\n' ||
    '    raise exception ''Al momento non puoi aprire bustine. Riprova più tardi.''' || E'\n' ||
    '      using errcode = ''P0001'';' || E'\n' ||
    '  end if;';

  v_def := pg_catalog.pg_get_functiondef('public.open_collectible_pack()'::regprocedure);
  if pg_catalog.strpos(v_def, v_anchor) = 0 then
    raise exception 'Could not locate open pack profile-check anchor; migration aborted.';
  end if;
  v_def := pg_catalog.replace(v_def, v_anchor, v_replacement);
  execute v_def;

  v_def := pg_catalog.pg_get_functiondef('public.open_collectible_pack_preview()'::regprocedure);
  if pg_catalog.strpos(v_def, v_anchor) = 0 then
    raise exception 'Could not locate preview pack profile-check anchor; migration aborted.';
  end if;
  v_def := pg_catalog.replace(v_def, v_anchor, v_replacement);
  execute v_def;

  insert into private.collectible_pack_action_blocks (
    user_id, action_key, blocked_until, internal_reason
  )
  values (
    '2579dc2a-4618-41b7-80cc-870cfd9f6018',
    'collectible_pack_open',
    timestamptz '2026-12-14 10:00:00 Europe/Rome',
    'temporary_time_limit'
  )
  on conflict (user_id, action_key) do update
    set blocked_until = excluded.blocked_until,
        internal_reason = excluded.internal_reason,
        created_at = pg_catalog.now();
end;
$migration$;
