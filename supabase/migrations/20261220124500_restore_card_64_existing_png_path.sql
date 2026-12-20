-- Restore card #64 to its verified original image object.
-- The corresponding WebP path was recorded in collectible_cards but no longer
-- exists in Storage. Keep the card row, ownership rows, and original PNG intact.

do $$
declare
  v_card_id uuid := 'e8cf42be-7e3f-4b9b-9441-88081b80d4ba';
  v_expected_old_path text := 'profetica/64-guardare-ma-non-toccare-b5814e5a-b7f5-452c-8e30-0521f216bbab.webp';
  v_restore_path text := 'profetica/64-guardare-ma-non-toccare-b5814e5a-b7f5-452c-8e30-0521f216bbab.png';
  v_current_path text;
begin
  select c.storage_path
    into v_current_path
  from public.collectible_cards c
  where c.id = v_card_id
  for update;

  if not found then
    raise exception 'La carta #64 non è presente nel catalogo.';
  end if;

  if v_current_path = v_restore_path then
    return;
  end if;

  if v_current_path is distinct from v_expected_old_path then
    raise exception 'Il percorso della carta #64 è cambiato: ripristino automatico interrotto per sicurezza.';
  end if;

  if not exists (
    select 1
    from storage.objects o
    where o.bucket_id = 'collectible-cards'
      and o.name = v_restore_path
  ) then
    raise exception 'Il PNG originale della carta #64 non risulta presente nello Storage.';
  end if;

  update public.collectible_cards
  set storage_path = v_restore_path,
      updated_at = pg_catalog.now()
  where id = v_card_id;
end;
$$;