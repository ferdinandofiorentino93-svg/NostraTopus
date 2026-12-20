# Topoloni Goat — Regolamento base

> Versione iniziale delle regole. Le decisioni non ancora comunicate dal game designer sono indicate come aperte e non vengono considerate definitive.

## 1. Obiettivo e preparazione

- Partita per due giocatori.
- Ogni giocatore inizia con **4 carte in mano** e **3 scudi**.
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

## 5. Spell

- Le Spell non sono Truppe.
- Per giocarle bisogna pagare il loro costo Aura.
- Producono effetti specifici, che saranno definiti carta per carta.
- Fuori dalla finestra di combattimento, il giocatore attivo può giocare Spell durante il proprio turno quando vuole, se ha Aura sufficiente.

## 6. Risposte durante il combattimento

Quando viene dichiarato un attacco:
1. si apre una finestra di risposta;
2. ha priorità il giocatore che difende;
3. il giocatore attaccante può rispondere;
4. i giocatori continuano ad alternarsi, giocando Spell e pagando ogni volta il relativo costo Aura;
5. quando entrambi passano consecutivamente, la catena si risolve dall'ultima Spell giocata alla prima;
6. conclusa la catena, viene risolto l'attacco dichiarato, salvo che un effetto abbia già modificato o interrotto la situazione.

La chiusura con due passaggi consecutivi è la convenzione tecnica adottata nella prima versione del motore e potrà essere modificata.

## 7. Commander e Zona Evento

- Ogni giocatore dispone di una zona Commander per una carta specifica che attribuisce abilità particolari.
- Solo determinate carte potranno essere collocate nella zona Commander. L'elenco delle carte ammesse e le regole di collocamento verranno definiti successivamente.
- La Zona Evento è condivisa. Le sue regole e i suoi effetti verranno definiti successivamente.

## 8. Abilità ed eccezioni

Le abilità specifiche delle carte possono modificare o sovrascrivere le regole generali. Il motore prevede un registro di effetti Spell: quando vengono definite le carte, si implementa il relativo effetto e lo si collega alla carta.

## 9. Regole ancora da definire

- Esito degli scontri con Omega identico.
- Condizioni e procedura esatta per attaccare direttamente gli scudi e per bloccare gli attacchi con le Truppe.
- Numero di attacchi consentiti e tempistiche di schieramento delle Truppe.
- Permanenza dell'Aura non spesa e possibile limite massimo.
- Regola di pesca quando il mazzo è vuoto.
- Classificazione delle singole carte come Truppa, Spell o Commander, e relativi valori Aura/Omega.
- Effetti delle singole carte e funzionamento della Zona Evento.
