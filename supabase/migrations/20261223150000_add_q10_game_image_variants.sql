alter table public.collectible_pack_settings
  add column if not exists game_image_quality text not null default 'q50';

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'collectible_pack_settings_game_image_quality_check'
      and conrelid = 'public.collectible_pack_settings'::regclass
  ) then
    alter table public.collectible_pack_settings
      add constraint collectible_pack_settings_game_image_quality_check
      check (game_image_quality in ('q50', 'q10'));
  end if;
end;
$$;

drop policy if exists "Signed-in users can read authorized Q10 game images" on storage.objects;

create policy "Signed-in users can read authorized Q10 game images"
on storage.objects
for select
to authenticated
using (
  bucket_id = 'collectible-cards'
  and (storage.foldername(name))[1] = 'game-q10'
  and (
    (select is_admin())
    or exists (
      select 1
      from latest_special_find sf
      where sf.singleton = true
        and ('game-q10/' || sf.storage_path) = objects.name
    )
    or exists (
      select 1
      from collectible_cards c
      join user_collectible_cards own on own.card_id = c.id
      where ('game-q10/' || c.storage_path) = objects.name
        and own.user_id = (select auth.uid())
        and own.quantity > 0
    )
    or exists (
      select 1
      from collectible_cards c
      where ('game-q10/' || c.storage_path) = objects.name
        and (
          (c.game_type = 'troop' and c.rarity_key = 'profetica')
          or c.game_type = 'commander'
        )
    )
    or (
      exists (
        select 1
        from profiles p
        where p.id = (select auth.uid())
          and lower(btrim(p.username)) = 'vullex'
      )
      and exists (
        select 1
        from collectible_cards c
        where ('game-q10/' || c.storage_path) = objects.name
          and c.rarity_key is distinct from 'forbidden'
      )
    )
  )
);


drop policy if exists "Signed-in users can read authorized Q50 game images" on storage.objects;

create policy "Signed-in users can read authorized Q50 game images"
on storage.objects
for select
to authenticated
using (
  bucket_id = 'collectible-cards'
  and (storage.foldername(name))[1] = 'game'
  and (
    (select is_admin())
    or exists (
      select 1
      from latest_special_find sf
      where sf.singleton = true
        and ('game/' || sf.storage_path) = objects.name
    )
    or exists (
      select 1
      from collectible_cards c
      join user_collectible_cards own on own.card_id = c.id
      where ('game/' || c.storage_path) = objects.name
        and own.user_id = (select auth.uid())
        and own.quantity > 0
    )
    or exists (
      select 1
      from collectible_cards c
      where ('game/' || c.storage_path) = objects.name
        and (
          (c.game_type = 'troop' and c.rarity_key = 'profetica')
          or c.game_type = 'commander'
        )
    )
    or (
      exists (
        select 1
        from profiles p
        where p.id = (select auth.uid())
          and lower(btrim(p.username)) = 'vullex'
      )
      and exists (
        select 1
        from collectible_cards c
        where ('game/' || c.storage_path) = objects.name
          and c.rarity_key is distinct from 'forbidden'
      )
    )
  )
);
