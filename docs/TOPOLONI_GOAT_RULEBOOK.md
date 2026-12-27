# Topoloni Goat — Regolamento base

> Versione iniziale delle regole. Le decisioni non ancora comunicate dal game designer sono indicate come aperte e non vengono considerate definitive.

## 1. Obiettivo e preparazione

- Partita per due giocatori.
- Ogni giocatore inizia con **4 carte in mano** e **3 scudi**.
- Il primo giocatore viene scelto con il **lancio della moneta**.
- Anche all'apertura del primo turno si applica la pescata: chi inizia pesca subito una quinta carta.
- La vittoria si ottiene portando gli scudi dell'avversario a **zero**.
- Un danno diretto rimuove 1 scudo. A zero scudi, la partita termina.
- Ogni mazzo deve contenere **esattamente 20 carte**: **12 Truppe**, **5 Spell** e **3 carte Evento**. Non sono ammesse composizioni con meno di tre Eventi. Le cinque Spell devono essere tutte diverse e i tre Eventi devono essere tutti diversi: è ammessa **una sola copia della stessa Spell** e **una sola copia dello stesso Evento** per mazzo.
- Ogni giocatore deve inoltre scegliere **1 Commander Profetica Outnumbered**, aggiuntiva rispetto alle carte del mazzo.
- Tutte le carte, Commander incluso, devono essere presenti nel catalogo personale del giocatore. Non è possibile inserire copie superiori a quelle effettivamente possedute.
- La classificazione operativa dipende dal campo `game_type` del catalogo, non soltanto dalla rarità. Alcune carte Omega sono Spell e alcune carte Alternative sono Eventi. Le Truppe sono le carte esplicitamente classificate `game_type = troop`; le Forbidden restano escluse.

## 2. Inizio del turno e Aura

All'inizio del proprio turno il giocatore:
1. stappa tutta l'Aura spesa nel turno precedente, rendendola nuovamente disponibile;
2. guadagna 2 punti Aura;
3. pesca 1 carta.

L'Aura è la risorsa necessaria per giocare le carte. Ogni carta indica il proprio costo e il giocatore deve avere Aura disponibile sufficiente per pagarlo. Quando una carta viene giocata, il costo viene **tappato**: non è più spendibile durante quel turno, ma non viene perso.

- L'Aura tappata torna disponibile all'inizio del turno successivo del suo proprietario.
- Il limite massimo di **10 punti** si applica alla somma di Aura disponibile e Aura tappata.
- Gli incrementi generati da abilità o effetti rispettano lo stesso limite.

## 3. Valori delle carte

Ogni carta giocabile avrà:
- **Aura:** costo per giocarla.
- **Omega:** valore unico di combattimento delle Truppe, che rappresenta attacco e costituzione/vita. La rarità `omega` è distinta dal tipo carta: l'appartenenza a Truppa, Spell o Evento dipende dal campo `game_type` del catalogo.

## 4. Truppe

- Ogni Truppa può dichiarare **un solo attacco per turno**.
- Il limite può essere superato soltanto quando un effetto di Truppa, Spell, Evento o Commander concede esplicitamente attacchi aggiuntivi.
- Il contatore degli attacchi si azzera all'inizio del turno del proprietario.
- Ogni campo dispone di 3 slot Truppa.
- Le Truppe servono ad attaccare le Truppe avversarie e a difendere gli scudi.
- In uno scontro tra due Truppe si confrontano i rispettivi valori Omega.
- La Truppa con Omega superiore distrugge quella con Omega inferiore.
- Non esistono danni cumulativi: non si sottraggono punti Omega e non si conserva danno residuo. La Truppa che sopravvive mantiene il proprio Omega originale.
- Se le due Truppe hanno lo stesso Omega, **vengono distrutte entrambe**.
- Gli scudi possono essere attaccati direttamente soltanto quando il difensore non ha Truppe sul campo. Effetti specifici di Truppe o Spell possono costituire eccezioni e infliggere danno diretto.

## 5. Classificazione delle carte

- Le Truppe ammesse sono le carte **Non Dignitose**, **Dignitose CMP** e **Profetiche**, quando il loro campo `game_type` è `troop`.
- Le 16 carte **Evento** sono: **My Secret** (#42), **Furiosa è nei guai!** (#48), **You are next, goat.** (#49), **Who is she?** (#58), **Guardare ma non toccare** (#64), **Salva anche me, Chef!** (#78), **Becoming Holmes** (#89), **Goffy's Dynasty** (#39), **Momento Game** (#50), **Pit. Niente Criminal Cup!** (#51), **Ci rivedremo, lo promett** (#52), **Scarta la prigione, altrimenti...** (#53), **Mai far arrabbiare la sposa** (#66), **Ti presto 5 euro** (#79), **Giavengers** (#80) e **My Secret Parte 2** (Omega Outnumbered).
- Le 8 **Spell** sono: **I Am The Blade** (#41), **Final Battle** (#54), **Lesbian Love** (#56), **Non si molla** (Omega Outnumbered), **L'ascensione** (Omega Outnumbered), **L'inizio della fine** (Omega Outnumbered), **Mary Holmes vs ???** (Omega Outnumbered) e **Possessione** (Omega Outnumbered). **Final Battle** costa 5 Aura e si attiva durante un combattimento tra Truppe; **Lesbian Love** costa 5 Aura e, se controlli esattamente 2 Truppe donna, distrugge tutte le Truppe avversarie. Per Lesbian Love soltanto sono considerate donne tutte le Truppe delle famiglie **Giorgia**, **Mary** e **Furiosa** (quattro carte per famiglia), più le due carte singole **Gabray Punk Rocker** (#19) e **Criminal Bombshell** (#71). Le Truppe delle altre 15 famiglie non contano per il requisito; eventuali Truppe maschili aggiuntive non impediscono l'attivazione, purché le donne controllate siano esattamente due. Questa classificazione è specifica di Lesbian Love e non introduce una regola generale di genere per il motore. **Becoming Holmes** costa 2 Aura e prepara un effetto una tantum: alla prossima distruzione di una tua Truppa, aggiunge alla mano una Truppa della stessa famiglia dal mazzo.
- Le carte Forbidden restano escluse.
- La categoria di ogni carta è determinata dal `game_type` effettivo del catalogo. Le 10 **Profetiche Outnumbered** restano invece i Commander.

## 5.1 Keyword di evocazione e famiglie

Le 18 famiglie-personaggio riconosciute dal catalogo sono: **Josh, Iaio, Bisio, Furiosa, Mary, Ferdi, Bera, Kuma, Giorgia, Vullo, Criminal, Chef, Ste, Samu, Pit, Marchett, Enry e Ivan**. Ogni carta del ciclo principale ha il campo esplicito `character_family`; l'associazione non si basa su una ricerca approssimativa del testo del nome.

- **Dignitosa:** per entrare in campo deve essere presente almeno una carta della stessa famiglia nella propria mano, sul proprio terreno o nel proprio cimitero. Il motore rivela automaticamente una carta valida, senza richiedere una scelta manuale; la carta rivelata non viene consumata.
- **CMP:** per entrare in campo deve essere presente almeno una versione **Dignitosa** o **Non Dignitosa** della stessa famiglia nella propria mano, sul proprio terreno o nel proprio cimitero. Il motore la rivela automaticamente, senza richiedere una scelta manuale; la carta rivelata non viene consumata.
- **Profetica:** per entrare in campo deve scegliere due carte della stessa famiglia dalla propria mano, dal proprio terreno o dal proprio cimitero; entrambe vengono rimescolate nel proprio mazzo. La scelta avviene nell'interfaccia dei dettagli tramite un elenco testuale con caselle di spunta, senza miniature delle carte.
- La carta **Ivan e Giorgia Conti di giardini sul cielo (#36)** appartiene alla famiglia **Ivan**.
- Le 18 carte Special sono esclusivamente collezionabili: `game_type = excluded`, non appartengono alle 18 famiglie, non hanno alcun ruolo nel gioco e non possono essere inserite nei mazzi. Le Profetiche Outnumbered sono classificate come Commander, non come Truppe. **Reiner che caga** è esclusa dal gioco.

Le condizioni sono controllate dal motore al momento dell'evocazione. Le carte richieste devono appartenere al giocatore che sta evocando e devono trovarsi in una delle tre zone indicate. Un Commander nella propria zona dedicata non conta come carta in mano, terreno o cimitero.

## 6. Spell

- Le Spell sono quattordici carte distinte, comprese alcune Omega Outnumbered: non sono Truppe. La rarità Omega non determina da sola il tipo carta.
- Per giocarle bisogna pagare il loro costo Aura.
- Producono effetti specifici, che potranno essere corretti e rifiniti durante la fase di testing.
- Fuori dalla finestra di combattimento, il giocatore attivo può giocare Spell durante il proprio turno quando vuole, se ha Aura sufficiente.
- **Lesbian Love** costa 5 Aura. Puoi risolverla soltanto se controlli esattamente 2 Truppe donna; quando si risolve, tutte le Truppe controllate dall'avversario vengono distrutte. Sono conteggiate le Truppe delle famiglie Giorgia, Mary e Furiosa, più Gabray Punk Rocker (#19) e Criminal Bombshell (#71). Le Truppe maschili non contano per il requisito; quindi puoi avere anche altre Truppe maschili sul tuo terreno. La distinzione è usata soltanto da questa carta.
- **Final Battle** costa 5 Aura e si gioca durante un combattimento tra due Truppe dal lato dell'attaccante. Si lancia una moneta: con testa la propria Truppa raddoppia il suo Omega, ottiene attacchi aggiuntivi fino a effettuare 3 attacchi totali nel turno e viene distrutta alla fine del turno; con croce la Truppa avversaria perde 3 Omega e il suo controllore sceglie una carta dalla mano da scartare, se ne ha.
- **Non si molla** costa 2 Aura e si gioca nella finestra di risposta quando una propria Truppa combatte una Truppa avversaria, sia come attaccante sia come difensore. Dopo il combattimento, se l'avversario distrugge la propria Truppa, il controllore lancia una moneta: con testa viene distrutta anche la Truppa avversaria che ha combattuto; con croce resta in campo. Se le due Truppe hanno Omega pari, vengono distrutte entrambe e la moneta non viene lanciata.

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
- Possono essere Commander esclusivamente le **Profetiche Outnumbered**. Le Omega Outnumbered sono Eventi, non Commander.
- Ogni Commander possiede due abilità:
  1. **Abilità passiva:** resta attiva finché il Commander non si trova nel cimitero. È quindi attiva anche quando il Commander si trova nella sua zona dedicata.
  2. **Abilità all'ingresso:** si attiva quando il Commander entra sul campo di gioco. È un effetto di ingresso, non un effetto passivo continuo.
- Quando il Commander viene distrutto e passa al cimitero, la sua abilità passiva si disattiva.
- Gli effetti specifici delle due abilità saranno definiti carta per carta.
- La Zona Evento è condivisa e contiene un solo Evento attivo. Gli effetti azionabili durante il turno sono utilizzabili dal giocatore attivo nella propria fase principale, salvo diversa indicazione della carta.
- **My Secret:** il giocatore attivo può mettere una carta dal proprio cimitero in fondo al mazzo per dare +2 Omega a una propria Truppa fino alla fine del turno.
- **Furiosa è nei guai!:** il giocatore attivo può riportare una propria Truppa dal terreno alla mano; tutte le Truppe avversarie perdono 2 Omega fino alla fine del turno.
- **You are next, goat.:** quando il giocatore attivo distrugge una Truppa avversaria in combattimento con una propria Truppa, lancia una moneta; testa assegna un attacco aggiuntivo alla Truppa attaccante.
- **Who is she?:** il giocatore attivo pesca una carta; se è una Truppa Dignitosa o CMP, la prima carta del mazzo avversario viene mandata al cimitero.
- **Guardare ma non toccare:** la mano del controllore dell'Evento è rivelata all'avversario; finché resta nella Zona Evento, le sue Truppe non subiscono gli effetti delle Spell avversarie.
- **Salva anche me, Chef!:** il giocatore attivo può tappare 2 Aura per aggiungere alla mano un personaggio dal proprio cimitero.
- **Becoming Holmes:** il giocatore attivo rivela dalla mano una Truppa Dignitosa o Non Dignitosa, aggiunge alla mano dal mazzo una Truppa CMP o Profetica e poi mette una carta dalla mano in fondo al mazzo.

## 9. Abilità ed eccezioni

Le abilità specifiche delle carte possono modificare o sovrascrivere le regole generali. Il motore dispone di registri separati per gli effetti di Truppe, Spell, Eventi e Commander; ogni `effect_id` collega la carta al relativo comportamento. Gli Eventi possono avere effetti all'ingresso, azioni durante il turno e trigger legati al combattimento.

## 10. Esaurimento dei mazzi e conclusione della partita

- Se un giocatore esaurisce il proprio mazzo, la partita continua: quel giocatore salta soltanto la fase di pescata, ma svolge normalmente il resto del turno e continua a guadagnare Aura.
- La partita termina quando **entrambi i mazzi sono vuoti**.
- A quel punto si confrontano gli scudi rimasti: vince chi ne ha di più; se il numero è uguale, la partita termina in pareggio.
- La sconfitta immediata per perdita di tutti gli scudi resta valida.

## 11. Regole definite e aspetti da rifinire in testing

- **Definito:** ogni Truppa dichiara un solo attacco per turno, salvo attacchi aggiuntivi concessi esplicitamente da effetti di Truppe, Spell, Eventi o Commander.
- **Definito:** l'Aura pagata viene tappata e torna disponibile all'inizio del turno successivo del proprietario; il limite di 10 si applica al totale disponibile più tappato.
- **Da definire:** le finestre temporali in cui è possibile schierare le Truppe.
- **Da rifinire in testing:** valori Aura/Omega e singoli effetti delle carte, abilità dei Commander, interazioni delle Spell e degli Eventi e comportamento operativo della Zona Evento. Le correzioni verranno introdotte dopo aver verificato le partite di prova.


## 12. Struttura tecnica del motore

Il nucleo JavaScript si trova in `src/topoloni-goat-engine.js`. Espone funzioni per creare lo stato iniziale con Commander separato, scegliere casualmente il primo giocatore tramite lancio della moneta, giocare una Truppa e una Spell, dichiarare un attacco, rispondere durante la catena, passare la priorità, applicare danno diretto, terminare il turno, risolvere automaticamente gli scontri con Omega uguale distruggendo entrambe le Truppe e spostare il Commander dalla sua zona al campo o al cimitero. Gestisce inoltre Aura disponibile e tappata con ripristino a inizio turno, il limite massimo di 10, un attacco per Truppa per turno con punti di estensione per effetti che concedono attacchi aggiuntivi e la conclusione per esaurimento di entrambi i mazzi.

Le definizioni delle carte passate al motore devono essere normalizzate almeno con questi campi:
- `id` e `name`;
- `game_type`: `troop`, `spell`, `event`, `commander` oppure `excluded`. La classificazione non si deduce soltanto da rarità o numerazione: alcune Omega Outnumbered sono Spell e alcune carte Alternative sono Eventi. Le 10 Profetiche Outnumbered restano `commander`; le 18 carte Special e Reiner che caga sono `excluded`.
- `character_family`: una delle 18 famiglie di personaggi, valorizzata soltanto sulle 72 carte del ciclo principale; resta NULL per Special, Commander, Eventi e carte non incluse nelle famiglie.
- `aura_cost`;
- `omega`, come valore di combattimento per le Truppe; non va confuso con `rarity_key = omega`, che identifica le carte Evento.
- `effect_id`, per collegare gli effetti delle Spell.

Gli effetti Spell vengono registrati tramite `registerSpellEffect(effectId, handler)`; gli Eventi tramite `registerEventEffect(effectId, handlers)`, con supporto per ingresso nella Zona Evento, azioni del turno e trigger di combattimento. Il motore include anche la protezione delle Truppe dagli effetti delle Spell avversarie quando è attivo **Guardare ma non toccare**.

Il motore verifica la composizione fissa 12/5/3 (20 carte), la presenza del Commander e la proprietà di tutte le copie selezionate attraverso la collezione personale fornita al giocatore (`ownedCards`, `collection` o `owned_cards`).

Il modulo rappresenta il motore di regole lato client. La creazione e il salvataggio di partite online tra utenti, la sincronizzazione in tempo reale e l'interfaccia di gioco interattiva saranno fasi successive.


### Commander nel motore

La creazione dello stato richiede un Commander distinto dalle voci del mazzo, passato come `player.commander` o `player.commander_card_id` insieme alla mappa delle definizioni carte. Il motore accetta soltanto una carta con `game_type = "commander"`, riservato alle Profetiche Outnumbered. Il Commander si trova inizialmente nella zona dedicata e non viene mescolato né pescato nel mazzo da 20.

Le abilità vengono collegate alla definizione della carta con due identificativi:
- `commander_passive_effect_id` (o `passive_effect_id`): identifica l'abilità passiva.
- `commander_enter_effect_id` (o `enter_effect_id`): identifica l'abilità che si attiva all'ingresso sul campo.

Le funzioni `registerCommanderPassiveEffect(id, handler)` e `registerCommanderEnterEffect(id, handler)` registrano i rispettivi effetti. `evaluateCommanderPassives(state, context)` restituisce i modificatori forniti dalle abilità passive dei Commander che non sono nel cimitero. `commanderEntersField(state, playerId)` rappresenta il cambio di zona verso il campo e attiva l'effetto di ingresso; `destroyCommander(state, playerId)` lo sposta nel cimitero e quindi disattiva la passiva.

Il costo e la finestra temporale per portare il Commander sul campo non sono ancora stati definiti. La funzione di ingresso rappresenta soltanto il cambio di zona e la relativa attivazione, senza aggiungere un costo Aura non specificato.
