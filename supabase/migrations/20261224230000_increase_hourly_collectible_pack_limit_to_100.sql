-- Increase the per-user rolling hourly collectible pack limit from 70 to 100.
-- Keep the existing 24-hour action block when the new threshold is exceeded.
-- Only change the threshold and its user-facing/internal reason.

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

  insert into private.collectible_pack_open_events(user_id)
  values (p_user_id);

  select count(*)::integer
    into v_open_count
  from private.collectible_pack_open_events e
  where e.user_id = p_user_id
    and e.opened_at > pg_catalog.now() - interval '1 hour';

  if v_open_count > 100 then
    insert into private.collectible_pack_action_blocks(
      user_id,
      action_key,
      blocked_until,
      internal_reason,
      created_at
    )
    values (
      p_user_id,
      'collectible_pack_open',
      pg_catalog.now() + interval '24 hours',
      'Rate limit automatico: oltre 100 bustine aperte in un''ora.',
      pg_catalog.now()
    )
    on conflict (user_id, action_key) do update
      set blocked_until = greatest(
            private.collectible_pack_action_blocks.blocked_until,
            excluded.blocked_until
          ),
          internal_reason = excluded.internal_reason,
          created_at = excluded.created_at;
  end if;
end;
$$;

revoke all on function private.record_collectible_pack_open(uuid)
  from public, anon, authenticated, service_role;
