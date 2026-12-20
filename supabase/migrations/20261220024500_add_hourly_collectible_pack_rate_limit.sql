create table if not exists private.collectible_pack_open_events (
  id bigint generated always as identity primary key,
  user_id uuid not null,
  opened_at timestamptz not null default pg_catalog.now()
);
create index if not exists collectible_pack_open_events_user_time_idx
  on private.collectible_pack_open_events (user_id, opened_at desc);
alter table private.collectible_pack_open_events enable row level security;
revoke all on private.collectible_pack_open_events from public, anon, authenticated, service_role;

create or replace function private.record_collectible_pack_open(p_user_id uuid)
returns void
language plpgsql
security definer
set search_path = pg_catalog, private
as $$
declare
  v_open_count integer;
begin
  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('nostratopus:collectible-pack-rate:' || p_user_id::text, 0)
  );
  insert into private.collectible_pack_open_events(user_id) values (p_user_id);
  select count(*)::integer into v_open_count
  from private.collectible_pack_open_events e
  where e.user_id = p_user_id
    and e.opened_at > pg_catalog.now() - interval '1 hour';
  if v_open_count > 70 then
    insert into private.collectible_pack_action_blocks(
      user_id, action_key, blocked_until, internal_reason, created_at
    )
    values (
      p_user_id, 'collectible_pack_open',
      pg_catalog.now() + interval '24 hours',
      'Rate limit automatico: oltre 70 bustine aperte in un''ora.',
      pg_catalog.now()
    )
    on conflict (user_id, action_key) do update
      set blocked_until = greatest(private.collectible_pack_action_blocks.blocked_until, excluded.blocked_until),
          internal_reason = excluded.internal_reason,
          created_at = excluded.created_at;
  end if;
end;
$$;
revoke all on function private.record_collectible_pack_open(uuid) from public, anon, authenticated, service_role;

do $migration$
declare v_def text; v_new text;
begin
  select pg_get_functiondef('private.nt_api_secdef_impl_18532()'::regprocedure) into v_def;
  v_new := replace(v_def,
    'raise exception ''Al momento non puoi aprire bustine. Riprova più tardi.''',
    'raise exception ''Hai superato 70 bustine in 1 ora: apertura bustine bloccata per 24 ore.''');
  if v_new = v_def then raise exception 'Controllo blocco funzione principale non trovato'; end if;
  v_def := v_new;
  v_new := replace(v_def,
    '  return pg_catalog.jsonb_build_object(' || chr(10) || '    ''cards'', v_pack,',
    '  perform private.record_collectible_pack_open(v_user_id);' || chr(10) || chr(10) ||
    '  return pg_catalog.jsonb_build_object(' || chr(10) || '    ''cards'', v_pack,');
  if v_new = v_def then raise exception 'Punto contatore funzione principale non trovato'; end if;
  execute v_new;

  select pg_get_functiondef('private.nt_api_secdef_impl_21008()'::regprocedure) into v_def;
  v_new := replace(v_def,
    'raise exception ''Al momento non puoi aprire bustine. Riprova più tardi.''',
    'raise exception ''Hai superato 70 bustine in 1 ora: apertura bustine bloccata per 24 ore.''');
  if v_new = v_def then raise exception 'Controllo blocco funzione wrapper non trovato'; end if;
  v_def := v_new;
  v_new := replace(v_def,
    '  return v_pack_result || pg_catalog.jsonb_build_object(',
    '  if v_bonus_credit_id is not null then' || chr(10) ||
    '    perform private.record_collectible_pack_open(v_user_id);' || chr(10) ||
    '  end if;' || chr(10) || chr(10) ||
    '  return v_pack_result || pg_catalog.jsonb_build_object(');
  if v_new = v_def then raise exception 'Punto contatore bustine bonus non trovato'; end if;
  execute v_new;
end;
$migration$;
