-- Le carte Special sono esclusivamente collezionabili e non partecipano a Topoloni Goat.
do $$
declare
  v_special_count integer;
begin
  select count(*) into v_special_count
  from public.collectible_cards
  where rarity_key = 'special';

  if v_special_count <> 18 then
    raise exception 'Attese 18 carte Special da escludere dal TCG, trovate %.', v_special_count;
  end if;
end $$;

update public.collectible_cards
set game_type = 'excluded',
    character_family = null,
    updated_at = now()
where rarity_key = 'special';

do $$
declare
  v_special_excluded integer;
  v_special_playable integer;
begin
  select count(*) into v_special_excluded
  from public.collectible_cards
  where rarity_key = 'special' and game_type = 'excluded';

  select count(*) into v_special_playable
  from public.collectible_cards
  where rarity_key = 'special' and game_type in ('troop','spell','event','commander');

  if v_special_excluded <> 18 or v_special_playable <> 0 then
    raise exception 'Classificazione Special non valida: escluse %, ancora giocabili %.', v_special_excluded, v_special_playable;
  end if;
end $$;
