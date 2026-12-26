-- Align Lady Furiosa's public rules text with the opponent-owned response and
-- correct Goffis' Dynasty's four supported character families.
update public.collectible_cards
set goat_effect_description = 'Fuori dal campo: scarta una carta dalla tua mano. Poi l’avversario sceglie se scartare una carta dalla propria mano (decidendo quale) oppure mandare al cimitero le prime 2 carte del proprio mazzo.
In campo · Aura 6 · Costituzione 4: una volta per turno puoi aggiungere una Spell dal tuo cimitero alla mano; poi manda la prima carta del tuo mazzo al cimitero.'
where lower(name) = lower('Lady Furiosa Regina Cattiva')
  and game_type = 'commander';

update public.collectible_cards
set goat_effect_description = 'I personaggi delle famiglie Furiosa, Giorgia, Ivan e Criminal guadagnano +1 Omega. Durante il proprio turno, il giocatore attivo può scegliere una carta dal cimitero avversario e rimescolarla nel mazzo del proprietario.'
where public_number = 39
  and game_type = 'event';
