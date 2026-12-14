create table public.lounge_messages (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  username text not null,
  message text not null check (length(btrim(message)) between 1 and 500),
  created_at timestamptz not null default now()
);

create index lounge_messages_created_at_idx
  on public.lounge_messages (created_at desc);

alter table public.lounge_messages enable row level security;

create policy lounge_messages_authenticated_read
  on public.lounge_messages
  for select to authenticated
  using (true);

revoke all on public.lounge_messages from anon, authenticated;
grant select on public.lounge_messages to authenticated;

create or replace function public.post_lounge_message(p_message text)
returns jsonb
language plpgsql
security definer
set search_path to 'pg_catalog', 'public'
as $function$
declare
  v_user_id uuid := auth.uid();
  v_message text := btrim(coalesce(p_message, ''));
  v_username text;
  v_row public.lounge_messages%rowtype;
begin
  if v_user_id is null then
    raise exception 'Devi accedere per scrivere nella chat.' using errcode = '42501';
  end if;

  if length(v_message) < 1 then
    raise exception 'Scrivi un messaggio prima di inviarlo.';
  end if;
  if length(v_message) > 500 then
    raise exception 'Il messaggio non può superare 500 caratteri.';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(
    pg_catalog.hashtextextended('lounge-message:' || v_user_id::text, 0)
  );

  if exists (
    select 1
    from public.lounge_messages m
    where m.user_id = v_user_id
      and m.created_at > pg_catalog.now() - interval '2 seconds'
  ) then
    raise exception 'Aspetta un paio di secondi prima di inviare un altro messaggio.';
  end if;

  select coalesce(nullif(btrim(p.display_name), ''), p.username)
    into v_username
  from public.profiles p
  where p.id = v_user_id;

  if v_username is null then
    raise exception 'Profilo utente non trovato.';
  end if;

  insert into public.lounge_messages(user_id, username, message)
  values (v_user_id, v_username, v_message)
  returning * into v_row;

  return pg_catalog.jsonb_build_object(
    'id', v_row.id,
    'user_id', v_row.user_id,
    'username', v_row.username,
    'message', v_row.message,
    'created_at', v_row.created_at
  );
end;
$function$;

revoke all on function public.post_lounge_message(text) from public, anon;
grant execute on function public.post_lounge_message(text) to authenticated;

do $publication$
begin
  if not exists (
    select 1
    from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'lounge_messages'
  ) then
    alter publication supabase_realtime add table public.lounge_messages;
  end if;
end;
$publication$;
