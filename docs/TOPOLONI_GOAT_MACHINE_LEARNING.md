# Topoloni Goat — Machine Learning CPU

## Stato attuale

La CPU usa una strategia ibrida:

1. **Heuristic baseline**: resta sempre disponibile e gestisce tutte le azioni.
2. **State-value model**: stima il vantaggio di una posizione dal punto di vista del giocatore che sta scegliendo; il valore entra nella valutazione di mosse, risposte e attacchi.
3. **Deck-value model**: stima la probabilità di vittoria di una lista da 20 carte e contribuisce a ordinare le combinazioni candidate del deck builder.

Il runtime e la pipeline di addestramento sono presenti. Il file iniziale public/models/topoloni-goat/model.json è volutamente marcato trained: false: **non c'è ancora un modello addestrato sui replay reali**. Finché non viene installato un modello compatibile, la CPU mantiene il comportamento euristico esistente.

Il modello è una piccola rete neurale MLP a due teste, con inferenza JavaScript senza dipendenze esterne. L'addestramento è offline e usa lo stesso schema di feature del runtime.

## Pipeline locale

### 1. Esporta il catalogo

Usa un ambiente locale e imposta le variabili senza inserirle nel codice o nel frontend:

- SUPABASE_URL
- SUPABASE_SERVICE_ROLE_KEY

Poi esegui:

    npm run goat:ml:export

Il comando legge public.collectible_cards e crea training/topoloni-goat-catalogue.json. La service key viene usata solo dallo script locale e non viene scritta nel file.

### 2. Genera replay di auto-partite

    npm run goat:ml:data -- --catalog training/topoloni-goat-catalogue.json --matches 200 --output training/topoloni-goat-selfplay.jsonl

La generazione usa:
- partite CPU contro CPU;
- seed riproducibili;
- Commander e archetipi di mazzo variati;
- campionamento delle posizioni durante la partita;
- target finali basati sull'esito effettivo del motore.

Per fare self-play iterativo con un modello già addestrato, passa --model public/models/topoloni-goat/model.json. Senza un modello valido, i replay vengono prodotti dalla baseline euristica.

Parametri opzionali:
- --sample-every 4: campiona una posizione ogni quattro azioni;
- --max-actions 500: limite di sicurezza per partita;
- --matches 200: numero di partite richieste.

### 3. Addestra le due teste

    npm run goat:ml:train -- --input training/topoloni-goat-selfplay.jsonl --output public/models/topoloni-goat/model.json --epochs 40

Il trainer produce:
- una rete per il valore degli stati, con target -1..1;
- una rete per la forza dei mazzi, con target 0..1;
- metriche RMSE di training e validation;
- conteggi e parametri del dataset.

### 4. Integra e distribuisci

Dopo aver esaminato le metriche e aver verificato il modello:
1. conserva una copia del precedente model.json;
2. sostituisci il file pubblico con il modello addestrato;
3. esegui npm run test:goat e npm run build;
4. pubblica il nuovo client.

La Single Player carica il modello dal percorso statico relativo a BASE_URL. Se il file manca, è incompatibile o non è addestrato, la CPU ripiega automaticamente sull'euristica. Il gioco non dipende da una chiamata remota durante il turno.

## Schema dati

Ogni riga del replay JSONL è uno dei seguenti record:

    {"task":"state_value","features":[0.0],"target":1,"matchSeed":17001}
    {"task":"deck_value","features":[0.0],"target":1,"matchSeed":17001}

Le dimensioni sono versionate:
- stato: 64 feature;
- mazzo: 48 feature;
- hidden layer: 24 unità per rete nella configurazione predefinita.

Non modificare l'ordine delle feature senza incrementare schemaVersion e aggiornare encoder, trainer e test nella stessa modifica.

## Strategia di miglioramento

La prima iterazione impara dai risultati del self-play della baseline. Per ridurre l'auto-conferma del comportamento iniziale, i replay esplorano combinazioni di famiglie e Commander diversi. Dopo il primo modello, è possibile ripetere il ciclo con il modello attivo e confrontare:
- win rate contro la baseline;
- win rate per Commander e archetipi;
- RMSE di validation;
- percentuale di mosse illegali o turni non conclusi;
- tempo medio di decisione.

Non sostituire la baseline solo sulla base dell'RMSE: il criterio decisivo è un torneo A/B su seed mai usati durante l'addestramento. Il modello non deve essere considerato migliore finché non vince più spesso della baseline su un campione separato.
