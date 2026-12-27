-- Remove the global multiplayer mode for "La carta più bella".
-- The personal, browser-local elimination tournament remains available.

do $cron$
begin
  if to_regclass('cron.job') is not null then
    perform cron.unschedule(jobid)
    from cron.job
    where jobname = 'card-beauty-multiplayer-autoadvance';
  end if;
end;
$cron$;

drop policy if exists "Signed-in users can read active card beauty thumbnails"
  on storage.objects;
drop function if exists public.can_read_active_card_beauty_thumbnail(text);

drop function if exists public.cast_card_beauty_multiplayer_vote(uuid, uuid);
drop function if exists public.get_card_beauty_multiplayer_state();
drop function if exists private.process_card_beauty_multiplayer();
drop function if exists private.advance_card_beauty_multiplayer();
drop function if exists private.ensure_card_beauty_multiplayer();

do $publication$
begin
  if exists (
    select 1 from pg_catalog.pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'card_beauty_multiplayer_state'
  ) then
    execute 'alter publication supabase_realtime drop table public.card_beauty_multiplayer_state';
  end if;

  if exists (
    select 1 from pg_catalog.pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'card_beauty_multiplayer_duels'
  ) then
    execute 'alter publication supabase_realtime drop table public.card_beauty_multiplayer_duels';
  end if;
end;
$publication$;

drop table if exists private.card_beauty_multiplayer_votes;
drop table if exists public.card_beauty_multiplayer_duels;
drop table if exists public.card_beauty_multiplayer_state;
