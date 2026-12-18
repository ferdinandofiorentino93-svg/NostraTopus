update public.ability_catalog
set description = 'Una volta attivata, dimezza i punti totali di tutti gli altri utenti. I punti tolti vengono arrotondati per eccesso. Chi subisce la Sbugbata finale ottiene uno scudo di 3 giorni contro un nuovo utilizzo della stessa abilità.'
where code = 'sbugbata_finale';