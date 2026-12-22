-- Make Giorgia D'Arco and Re Stregone Sburrazio draw effects mandatory and automatic.
-- Their engine triggers run during the normal turn draw phase; only the required
-- card selection remains interactive.

update public.collectible_cards
set goat_effect_description = 'Fuori dal campo: Durante la fase di pesca, rivela obbligatoriamente le prime 2 carte del tuo mazzo. Scegline una da aggiungere alla mano e metti l’altra in fondo al mazzo. L’effetto si attiva automaticamente.
In campo · Aura 6 · Omega 4: Puoi distruggere una carta Evento sul terreno; questa carta guadagna +1 Omega.'
where lower(name) = lower('Giorgia D''arco')
  and game_type = 'commander';

update public.collectible_cards
set goat_effect_description = 'Fuori dal campo: Durante la fase di pesca, rivela la carta appena pescata. Se è un Evento, pesca automaticamente 1 carta e metti una carta dalla tua mano in fondo al mazzo. L’effetto è obbligatorio e si attiva automaticamente.
In campo · Aura 6 · Omega 5: Quando entra in campo, puoi scartare una carta per distruggere un Evento.'
where lower(name) = lower('Re Stregone Sburrazio')
  and game_type = 'commander';
