do $$
declare
  v_omega_count integer;
  v_alternative_count integer;
begin
  select count(*) into v_omega_count
  from public.collectible_cards
  where rarity_key = 'omega';
  if v_omega_count <> 12 then
    raise exception 'Attese 12 carte di rarità Omega, trovate %.', v_omega_count;
  end if;

  select count(*) into v_alternative_count
  from public.collectible_cards
  where public_number = any(array[39,42,48,49,50,51,52,53,58,64,78,89]::smallint[]);
  if v_alternative_count <> 12 then
    raise exception 'Attese 12 carte Alternative, trovate %.', v_alternative_count;
  end if;
end $$;

-- La rarità Omega identifica le carte Evento, comprese le Omega Outnumbered.
update public.collectible_cards
set game_type = 'event',
    character_family = null,
    updated_at = now()
where rarity_key = 'omega';

-- Le dodici carte Alternative sono Spell.
update public.collectible_cards
set game_type = 'spell',
    character_family = null,
    updated_at = now()
where public_number = any(array[39,42,48,49,50,51,52,53,58,64,78,89]::smallint[]);

do $$
declare
  v_events integer;
  v_spells integer;
  v_commanders integer;
  v_bad_omega integer;
  v_bad_alternative integer;
begin
  select count(*) into v_events from public.collectible_cards where game_type = 'event';
  select count(*) into v_spells from public.collectible_cards where game_type = 'spell';
  select count(*) into v_commanders from public.collectible_cards where game_type = 'commander';

  select count(*) into v_bad_omega from public.collectible_cards
  where rarity_key = 'omega' and game_type <> 'event';

  select count(*) into v_bad_alternative from public.collectible_cards
  where public_number = any(array[39,42,48,49,50,51,52,53,58,64,78,89]::smallint[])
    and game_type <> 'spell';

  if v_events <> 12 then raise exception 'Dopo la riclassificazione sono attesi 12 Eventi, trovati %.',v_events; end if;
  if v_spells <> 12 then raise exception 'Dopo la riclassificazione sono attese 12 Spell, trovate %.',v_spells; end if;
  if v_commanders <> 10 then raise exception 'I 10 Commander Profetici Outnumbered dovevano restare invariati; trovati %.',v_commanders; end if;
  if v_bad_omega <> 0 or v_bad_alternative <> 0 then
    raise exception 'Verifica classificazione non superata: Omega errate %, Alternative errate %.',v_bad_omega,v_bad_alternative;
  end if;
end $$;
