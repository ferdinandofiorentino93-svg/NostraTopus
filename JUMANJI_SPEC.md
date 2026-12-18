# JumanJi — specifica funzionale

## Posizione nell'app
Aggiungere **JumanJi** alla sezione **Tempo Libero**. È una modalità autonoma basata sul sistema Sfida NostraTopus. Non sostituisce le sfide esistenti, Tokyo o altri giochi.

## Obiettivo e struttura
- Gioco da tavolo a percorso circolare, ispirato al gioco dell'oca e all'atmosfera avventurosa di Jumanji.
- Ogni partecipante lancia un dado virtuale e avanza sul circuito; la posizione è persistente per partita.
- Vittoria: vince immediatamente il primo partecipante che conquista almeno **6 lauree** (badge/titoli) in **6 argomenti distinti**, superando le relative prove difficili. Non è necessario completare un giro aggiuntivo.
- Una laurea per argomento per partita: le lauree duplicate non vengono assegnate. Quando un giocatore ottiene la sesta laurea distinta, la partita termina e quel giocatore vince.
- Partita multiplayer: ordine turni deterministico, dado generato server-side, azioni risolte atomicamente. Prevedere anche modalità solitaria contro il tabellone se compatibile con le convenzioni UI esistenti.
- Circuito composto da 48 caselle, configurabili lato database.

## Domande e lauree
- Riutilizzare il catalogo della modalità Sfida (`challenge_topics` e `challenge_questions`) per tutti gli argomenti effettivamente caricati, senza creare un archivio parallelo né hardcodare l'elenco dei temi.
- Selezionare solo topic attivi con 100 domande complete; generare domande casuali, preferendo difficoltà `difficile` e `molto difficile`. Le domande difficili sono la regola; `medio` solo come fallback se il tema non ha ancora un numero adeguato di quesiti difficili.
- Le domande devono provenire da tutti gli argomenti disponibili. Evitare ripetizioni nella stessa partita finché rimangono quesiti non usati.
- Risposta corretta: supera la prova; sulle caselle Laurea, assegna la laurea per quel tema. Risposta errata: applica il malus della casella o un turno di stallo definito dal tipo casella.
- La risposta corretta deve essere validata esclusivamente lato server; non inviare `answer_index` o spiegazioni contenenti la risposta prima che il giocatore risponda.

## Caselle
Tipologie configurabili:
1. **Sfida/Laurea** — domanda difficile su un argomento casuale o indicato; se superata, assegna la laurea.
2. **Aura + / Aura −** — guadagna o perde una quantità casuale entro limiti configurati.
3. **Strumentopoli** — ricevi uno strumentopolo casuale idoneo oppure perdi uno strumento posseduto, se presente.
4. **Bustine in inflazione** — aumenta temporaneamente il prezzo delle bustine per il solo giocatore, per una durata limitata. Deve essere un moltiplicatore personale che si somma in modo sicuro al prezzo calcolato dall'inflazione generale; non modificare il prezzo globale e non sovrascrivere altri moltiplicatori.
5. **Sbugbata finale** — applica una singola sbugbata al solo giocatore che è atterrato sulla casella. Rispettare immunità, cooldown e regole attuali; non selezionare un bersaglio diverso e non colpire altri utenti.
6. **Smarmellata** — prova ad applicare una smarmellata relativa a una scommessa attiva scelta casualmente tra quelle valide per il giocatore. Solo se esiste una scommessa idonea e se il giocatore non è protetto dallo scudo smarmellata attivo. Se non esistono scommesse eleggibili o lo scudo blocca l'effetto, convertire l'esito in un piccolo malus/effetto alternativo senza errore tecnico. Non creare scommesse o smarmellate fittizie.
7. **Indovinello JumanJi** — enigma narrativo originale in stile avventura/pericolo, con testo, risposta e spiegazione; niente riproduzione di battute o enigmi protetti del film. Risposta corretta: premio; errata: penalità o perdita di turno.
8. **Avanzamento/arretramento** — muovi ulteriori caselle o torna indietro.
9. **Rifugio/scudo** — ottieni protezione temporanea da un effetto casuale.
10. **Imprevisto** — evento narrativo che risolve un effetto casuale tra quelli validi.

## Effetti economici e sicurezza
- Ogni effetto deve essere registrato in un ledger dedicato con partita, turno, utente, casella, tipo, valore, metadati e timestamp; impedire doppie applicazioni via idempotency key.
- Tutti i delta Aura vanno nel portafoglio reale `bet_wallets`/ledger già usato dall'app, con causale dedicata `jumanji_reward` o `jumanji_penalty`; mai modificare solo un contatore locale o visuale.
- Strumenti: riutilizzare i cataloghi/inventari e le funzioni RPC attuali, preservando vincoli di proprietà, quantità e trasferibilità. Non inventare strumenti.
- Prezzo bustine: preferire un effetto personale con `expires_at`; non cambiare il prezzo base, l'inflazione globale o il wallet degli altri giocatori. Alla scadenza il prezzo torna automaticamente alla composizione dei modificatori ancora attivi.
- Sbugbata e smarmellata: riutilizzare procedure e verifiche già implementate, senza duplicare la logica di attacco. La sbugbata deve essere singola e mirata al giocatore corrente; la smarmellata deve scegliere solo una scommessa realmente attiva/eleggibile e rispettare lo scudo di tre giorni.
- Nessun effetto può portare il wallet sotto zero; limitare importi, durata e numero di effetti consecutivi, con valori definiti in tabella configurazione.
- Le ricompense e penalità si applicano nel backend in transazione insieme all'aggiornamento della posizione, mai da client.

## Dati e backend da implementare
Aggiungere migrazioni Supabase per:
- `jumanji_games`: partita, stato, creatore, ordine partecipanti, giocatore di turno, round, data inizio/fine e vincitore.
- `jumanji_players`: giocatore, posizione (0..47), lauree ottenute (topic id), turni saltati, stato.
- `jumanji_board_spaces`: definizione delle 48 caselle (indice, tipo, configurazione JSON, attiva).
- `jumanji_riddles`: indovinelli (testo, opzioni/risposta o validatore server-side, spiegazione, difficoltà, attivo).
- `jumanji_turns`: dado, posizione iniziale/finale, casella risolta, domanda/indovinello assegnato, esito, timestamp.
- `jumanji_effects`: ledger idempotente per gli effetti descritti.
- `jumanji_price_modifiers`: moltiplicatori personali con scadenza, partita e origine.
- Relazioni, indici, check constraints, RLS deny-by-default e funzioni `SECURITY DEFINER` con `search_path` ristretto. Revocare accesso diretto alle tabelle e concedere solo RPC necessarie.
- RPC minime: `jumanji_get_lobby` e `jumanji_get_my_games` (per ritrovare le partite aperte/in corso), crea/entra/avvia partita, recupera stato, lancia dado, restituisci domanda o indovinello senza soluzione e invia risposta. Le prove usano uno stato pending-answer protetto; movimento, risultati ed effetti sono risolti server-side.
- Il server verifica turno corrente, appartenenza, stato partita, movimento, risposta, lauree non duplicate, saldo e validità degli effetti. Il client non può passare valori di dado, importi Aura, tipo effetto, bersaglio, prezzo o soluzione.
- Pulizia/timeout per partite abbandonate e rimozione automatica dei modificatori scaduti in lettura o job schedulato.

## UI/UX
- In Tempo Libero aggiungere una card **JumanJi** con sottotitolo: “Il tabellone ti osserva. Conquista 6 lauree e fuggi dal circuito.”
- Schermata partita: tabellone circolare con numeri e icone, pedine distinte, dado animato, posizione/turno, contatore lauree `x/6`, elenco delle lauree, testo della casella ed eventuale domanda/indovinello.
- Feedback narrativo per ogni evento, registro effetti e cronologia turni.
- Mobile-first, tabellone adattivo e accessibile; non usare un'immagine piatta come unica interazione.
- Stati chiari: lobby, in corso, risposta in attesa, completata, abbandonata.
- Mostrare importo/durata degli effetti prima della conferma solo quando l'esito non è già determinato dal lancio server-side; evitare di rivelare risposte.

## Contenuti iniziali
- Usare tutti gli argomenti che risultano effettivamente caricati in `challenge_topics`; non limitarsi ai temi elencati in questa specifica.
- Preparare un set iniziale di almeno 30 indovinelli originali in italiano, con soluzioni e spiegazioni lato server. Alternare enigmi logici, osservazione, parole e deduzione, tono avventuroso/ironico e difficoltà elevata.
- Preparare le 48 caselle con mix iniziale: circa 40% sfida/laurea, 15% Aura, 10% strumenti, 8% effetti bustine, 6% imprevisto/indovinello, 6% sbugbata, 5% smarmellata, restante avanzamento/arretramento e protezioni. La distribuzione effettiva può essere bilanciata dopo test e deve restare configurabile.

## Criteri di accettazione
- JumanJi compare nella sezione Tempo Libero e non altera le altre modalità.
- Una partita usa tutti gli argomenti attivi e caricati come sorgente di domande e non espone le soluzioni al client.
- Il primo giocatore che raggiunge 6 lauree distinte vince immediatamente, senza obbligo di completare un giro del tabellone.
- Un effetto personale non cambia i valori globali né colpisce altri giocatori.
- Effetti Aura aggiornano il portafoglio reale una sola volta e sono visibili nello storico.
- Prezzo bustine torna corretto dopo la scadenza senza cancellare altri modificatori.
- Sbugbata è singola e unicamente sul giocatore interessato.
- Smarmellata usa una scommessa casuale realmente eleggibile e rispetta lo scudo; nessuna scommessa eleggibile produce fallback sicuro.
- Movimento, dadi, premi, penalità e soluzioni sono server-authoritative.
- Testare due utenti concorrenti, retry RPC, abbandono, wallet basso, inventario vuoto, assenza scommesse eleggibili, scudo attivo e scadenza modificatori.