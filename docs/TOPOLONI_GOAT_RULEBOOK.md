# Topoloni Goat — Regolamento base

> Versione iniziale delle regole. Le decisioni non ancora comunicate dal game designer sono indicate come aperte e non vengono considerate definitive.

## 1. Obiettivo e preparazione

- Partita per due giocatori.
- Ogni giocatore inizia con **4 carte in mano** e **3 scudi**.
- Il motore applica la pesca anche all'apertura del primo turno: il giocatore che inizia pesca subito una quinta carta. Questa è l'interpretazione attualmente implementata della regola "ogni turno".
- La vittoria si ottiene portando gli scudi dell'avversario a **zero**.
- Un danno diretto rimuove 1 scudo. A zero scudi, la partita termina.
- I mazzi possono contenere fino a 20 carte, secondo le regole di costruzione già definite.

## 2. Inizio del turno e Aura

All'inizio del proprio turno il giocatore:
1. pesca 1 carta;
2. guadagna 1 punto Aura.

L'Aura è la risorsa necessaria per giocare le carte. Ogni carta avrà un costo Aura e il giocatore deve avere punti sufficienti per pagarlo. Il costo viene sottratto quando la carta viene giocata.

**Implementazione provvisoria:** i punti Aura non spesi restano nel totale e il motore aggiunge 1 punto a ogni nuovo turno. Non è stato ancora indicato un limite massimo né se l'Aura debba essere azzerata o ricaricata in altro modo.

## 3. Valori delle carte

Ogni carta giocabile avrà:
- **Aura:** costo per giocarla.
- **Omega:** valore unico delle Truppe, che rappresenta sia attacco sia costituzione/vita.

## 4. Truppe

- Ogni campo dispone di 3 slot Truppa.
- Le Truppe servono ad attaccare le Truppe avversarie e a difendere gli scudi.
- In uno scontro tra due Truppe si confrontano i rispettivi valori Omega.
- La Truppa con Omega superiore distrugge quella con Omega inferiore.
- Non esistono danni cumulativi: non si sottraggono punti Omega e non si conserva danno residuo. La Truppa che sopravvive mantiene il proprio Omega originale.

**Regola aperta:** l'esito di uno scontro con Omega identico non è ancora stato definito. Il motore sospende la risoluzione di quel singolo scontro e attende la regola definitiva.

## 5. Classificazione delle carte

- Le Truppe ammesse sono le carte **Non Dignitose**, **Dignitose CMP** e **Profetiche**, escluse le Profetiche che riportano la dicitura **ALTERNATIVE**.
- Le Profetiche con la dicitura **ALTERNATIVE** sono carte **Evento**.
- Tutte le carte **Omega**, sia numerate sia Outnumbered, sono **Spell**: non sono Eventi e non sono Truppe.
- Le carte Forbidden restano escluse.
- Il Commander resta una carta aggiuntiva scelta esclusivamente tra le Profetiche Outnumbered.

## 6. Spell

- Le Spell non sono Truppe.
- Per giocarle bisogna pagare il loro costo Aura.
- Producono effetti specifici, che saranno definiti carta per carta.
- Fuori dalla finestra di combattimento, il giocatore attivo può giocare Spell durante il proprio turno quando vuole, se ha Aura sufficiente.

## 7. Risposte durante il combattimento

Quando viene dichiarato un attacco:
1. si apre una finestra di risposta;
2. ha priorità il giocatore che difende;
3. il giocatore attaccante può rispondere;
4. i giocatori continuano ad alternarsi, giocando Spell e pagando ogni volta il relativo costo Aura;
5. quando entrambi passano consecutivamente, la catena si risolve dall'ultima Spell giocata alla prima;
6. conclusa la catena, viene risolto l'attacco dichiarato, salvo che un effetto abbia già modificato o interrotto la situazione.

La chiusura con due passaggi consecutivi è la convenzione tecnica adottata nella prima versione del motore e potrà essere modificata.

## 8. Commander e Zona Evento

- Durante la costruzione del mazzo, ogni giocatore sceglie **1 Commander aggiuntivo**, separato dalle 20 carte del mazzo.
- Possono essere Commander esclusivamente le **Profetiche Outnumbered** (carte con rarità Profetica non numerate). Le Profetiche numerate, le Omega Outnumbered e le altre carte non sono ammesse come Commander.
- Ogni Commander possiede due abilità:
  1. **Abilità passiva:** resta attiva finché il Commander non si trova nel cimitero. È quindi attiva anche quando il Commander si trova nella sua zona dedicata.
  2. **Abilità all'ingresso:** si attiva quando il Commander entra sul campo di gioco. È un effetto di ingresso, non un effetto passivo continuo.
- Quando il Commander viene distrutto e passa al cimitero, la sua abilità passiva si disattiva.
- Gli effetti specifici delle due abilità saranno definiti carta per carta.
- La Zona Evento è condivisa. Le sue regole e i suoi effetti verranno definiti successivamente.

## 9. Abilità ed eccezioni

Le abilità specifiche delle carte possono modificare o sovrascrivere le regole generali. Il motore prevede un registro di effetti Spell: quando vengono definite le carte, si implementa il relativo effetto e lo si collega alla carta.

## 10. Regole ancora da definire

- Criterio per stabilire quale giocatore inizia.
- Esito degli scontri con Omega identico.
- Condizioni e procedura esatta per attaccare direttamente gli scudi e per bloccare gli attacchi con le Truppe.
- Numero di attacchi consentiti e tempistiche di schieramento delle Truppe.
- Permanenza dell'Aura non spesa e possibile limite massimo.
- Regola di pesca quando il mazzo è vuoto.
- Individuazione delle Profetiche con dicitura ALTERNATIVE e classificazione come Eventi.
- Regole, effetti e collocazione delle carte Evento.
- Effetti specifici delle abilità dei Commander, effetti delle singole Spell e delle carte Evento, e funzionamento della Zona Evento.


## 11. Struttura tecnica del motore

Il nucleo JavaScript si trova in `src/topoloni-goat-engine.js`. Espone funzioni per creare lo stato iniziale con Commander separato, giocare una Truppa, giocare una Spell, dichiarare un attacco, rispondere durante la catena, passare la priorità, applicare danno diretto, terminare il turno, gestire uno scontro Omega in parità e spostare il Commander dalla sua zona al campo o al cimitero.

Le definizioni delle carte passate al motore devono essere normalizzate almeno con questi campi:
- `id` e `name`;
- `game_type`: `troop`, `spell` oppure `event`;
- `aura_cost`;
- `omega`, per le Truppe;
- `effect_id`, per collegare gli effetti delle Spell.

Gli effetti vengono registrati tramite `registerSpellEffect(effectId, handler)`. Il gestore riceve lo stato e funzioni di supporto per danno diretto, incremento Aura, pesca e distruzione di una Truppa. Al momento non sono registrati effetti specifici, perché le singole carte non sono ancora state definite.

Il modulo rappresenta il motore di regole lato client. La creazione e il salvataggio di partite online tra utenti, la sincronizzazione in tempo reale e l'interfaccia di gioco interattiva saranno fasi successive.


### Commander nel motore

La creazione dello stato richiede un Commander distinto dalle voci del mazzo, passato come `player.commander` o `player.commander_card_id` insieme alla mappa delle definizioni carte. Il motore accetta soltanto una carta con `rarity_key = "profetica"` e `public_number = null`. Il Commander si trova inizialmente nella zona dedicata e non viene mescolato né pescato nel mazzo da 20.

Le abilità vengono collegate alla definizione della carta con due identificativi:
- `commander_passive_effect_id` (o `passive_effect_id`): identifica l'abilità passiva.
- `commander_enter_effect_id` (o `enter_effect_id`): identifica l'abilità che si attiva all'ingresso sul campo.

Le funzioni `registerCommanderPassiveEffect(id, handler)` e `registerCommanderEnterEffect(id, handler)` registrano i rispettivi effetti. `evaluateCommanderPassives(state, context)` restituisce i modificatori forniti dalle abilità passive dei Commander che non sono nel cimitero. `commanderEntersField(state, playerId)` rappresenta il cambio di zona verso il campo e attiva l'effetto di ingresso; `destroyCommander(state, playerId)` lo sposta nel cimitero e quindi disattiva la passiva.

Il costo e la finestra temporale per portare il Commander sul campo non sono ancora stati definiti. La funzione di ingresso rappresenta soltanto il cambio di zona e la relativa attivazione, senza aggiungere un costo Aura non specificato.
