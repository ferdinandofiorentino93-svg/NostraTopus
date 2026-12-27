-- Apply the game designer's updated classifications and effects to the Topoloni Goat catalog.

UPDATE public.collectible_cards
SET game_type = 'event',
    aura_cost = NULL,
    effect_id = 'my_secret_graveyard_bottom_buff_troop',
    goat_effect_description = 'Durante il proprio turno, puoi mettere una carta dal tuo cimitero in fondo al mazzo per far guadagnare +2 Omega a una tua Truppa fino alla fine del turno.'
WHERE id = '1accd542-2cc5-4d7b-b92d-c71201e1b3b7';

UPDATE public.collectible_cards
SET game_type = 'event',
    aura_cost = NULL,
    effect_id = 'furiosa_bounce_team_omega_debuff',
    goat_effect_description = 'Durante il proprio turno, puoi riportare una tua Truppa dal terreno alla mano. Se lo fai, tutte le Truppe controllate dall’avversario perdono 2 Omega fino alla fine del turno.'
WHERE id = '5253742c-9897-4138-ac46-7f35a854e462';

UPDATE public.collectible_cards
SET name = 'You are next, goat.',
    game_type = 'event',
    aura_cost = NULL,
    effect_id = 'you_are_next_goat_kill_coin_extra_attack',
    goat_effect_description = 'Quando una tua Truppa distrugge una Truppa avversaria in combattimento, lancia una moneta. Se esce testa, la Truppa attaccante ottiene un attacco aggiuntivo in questo turno.'
WHERE id = '4f265286-db11-432c-bfb3-b8259a919e3e';

UPDATE public.collectible_cards
SET game_type = 'event',
    aura_cost = NULL,
    effect_id = 'who_is_she_draw_dignitosa_mill',
    goat_effect_description = 'Durante il proprio turno, puoi pescare una carta. Se la carta pescata è una Truppa Dignitosa o CMP, manda la prima carta del mazzo avversario al cimitero.'
WHERE id = '1d34f39e-b924-4720-adf2-b12131470d18';

UPDATE public.collectible_cards
SET game_type = 'event',
    aura_cost = NULL,
    effect_id = 'guardare_ma_non_toccare_reveal_hand_spell_protection',
    goat_effect_description = 'La tua mano è rivelata all’avversario. Finché questo Evento resta nella Zona Evento, le tue Truppe non subiscono gli effetti delle Spell avversarie.'
WHERE id = 'e8cf42be-7e3f-4b9b-9441-88081b80d4ba';

UPDATE public.collectible_cards
SET game_type = 'spell',
    aura_cost = 5,
    effect_id = 'final_battle_coin_combat_buff_or_discard',
    goat_effect_description = 'Costo Aura 5. Durante un combattimento tra due Truppe, lancia una moneta. Testa: la tua Truppa raddoppia il proprio Omega, ottiene attacchi aggiuntivi fino a effettuare 3 attacchi nel turno e viene distrutta alla fine del turno. Croce: la Truppa avversaria perde 3 Omega e il suo controllore scarta una carta dalla mano, se ne ha.'
WHERE id = '584c9dff-ad9b-4a69-bd2b-c80447c75aeb';

UPDATE public.collectible_cards
SET name = 'Salva anche me, Chef!',
    game_type = 'event',
    aura_cost = NULL,
    effect_id = 'salva_anche_me_chef_spend_two_aura_recover_character',
    goat_effect_description = 'Durante il proprio turno, puoi tappare 2 Aura per aggiungere un personaggio dal tuo cimitero alla mano.'
WHERE id = 'd476b4aa-c4d8-401e-be8d-8f2d9559962e';

UPDATE public.collectible_cards
SET game_type = 'event',
    aura_cost = NULL,
    effect_id = 'becoming_holmes_reveal_search_cmp_prophetic_bottom',
    goat_effect_description = 'Durante il proprio turno, rivela una carta personaggio Dignitosa o Non Dignitosa dalla mano per aggiungere alla mano una Truppa CMP o Profetica dal tuo mazzo; poi metti una carta dalla mano in fondo al mazzo.'
WHERE id = 'a3c6208a-0129-403d-b9e0-67bf33355280';
