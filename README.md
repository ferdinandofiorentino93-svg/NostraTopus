# NostraTopus

Piattaforma privata di previsioni e domande sul mondo, per un gruppo di amici.

## Funzionalità previste

- Registrazione e accesso degli utenti.
- Ruoli **admin** e **giocatore**.
- Domande a risposta chiusa e aperta.
- Gestione delle domande, delle opzioni, della soluzione e della data di chiusura da parte dell'admin.
- Punteggio per risposta corretta personalizzabile (predefinito: +1), inclusi valori negativi.
- Valutazione manuale delle risposte aperte.
- Bonus e penalità manuali.
- Classifica generale aggiornata automaticamente.

## Stack

- React + Vite per l'interfaccia.
- Supabase Auth per gli account.
- Supabase Postgres per domande, risposte e punteggi.
- Row Level Security (RLS) per separare i permessi di amministrazione da quelli dei giocatori.

## Stato

Struttura iniziale del progetto. Per attivare registrazione, database e classifica occorre creare un progetto Supabase e configurare le variabili d'ambiente indicate in `.env.example`.

## Avvio in locale

```bash
npm install
cp .env.example .env
npm run dev
``

Compila il database eseguendo lo script SQL in `supabase/schema.sql` dal SQL Editor di Supabase.
