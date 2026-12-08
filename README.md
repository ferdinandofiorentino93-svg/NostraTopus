# NostraTopus

Piattaforma di previsioni e domande sul mondo, pensata per un gruppo privato di amici.

## Funzionalità

- Registrazione e accesso con email e password.
- Ruoli **admin** e **giocatore**.
- Domande a scelta multipla e domande aperte.
- Scadenza facoltativa per ogni domanda.
- Punti della risposta corretta personalizzabili (predefinito +1; sono ammessi anche valori negativi).
- Calcolo dei punti per le risposte chiuse.
- Valutazione manuale delle risposte aperte.
- Bonus e penalità manuali.
- Classifica generale calcolata dal database.

## Notifiche

- Il centro notifiche interno avvisa automaticamente tutti gli iscritti quando viene pubblicata una nuova scommessa o una nuova previsione.
- Le notifiche non lette sono accessibili dalla campanella nella barra superiore.
- Le notifiche push web sono facoltative: ogni utente può abilitarle o disabilitarle dal pannello della campanella.
- La prima volta, l'amministratore deve aprire la campanella e selezionare **Configura notifiche push**. Le chiavi private vengono conservate in Supabase Vault; non vanno inserite nel frontend o nei Secrets di GitHub.
- Dopo la configurazione, ogni utente può scegliere **Attiva notifiche push** sul proprio dispositivo e concedere il permesso al browser. Per riceverle su iPhone/iPad, aggiungere prima NostraTopus alla schermata Home; su Android usare un browser che supporti Web Push.
- Le notifiche push sono inviate dalla Edge Function `nostratopus-push`; il dispatch asincrono usa `pg_net`.

La notifica interna resta disponibile anche se l'utente non ha attivato le push.

## Tecnologie

- React + Vite.
- Supabase Auth e Postgres.
- Row Level Security (RLS) per proteggere domande, risposte e funzioni amministrative.

## 1. Configura Supabase

1. Crea un progetto su [Supabase](https://supabase.com/).
2. Apri **SQL Editor** nel progetto.
3. Incolla ed esegui tutto il contenuto di `supabase/schema.sql`.
4. Da **Project Settings → API** copia il Project URL e la chiave **anon/public**. Non usare mai la `service_role` key nel browser.

## 2. Crea il tuo account amministratore

1. Avvia l'app e registrati con la tua email e il nome visualizzato che vuoi usare.
2. Quando il profilo è stato creato, torna in Supabase → **SQL Editor**.
3. Esegui questa query sostituendo l'indirizzo con quello usato nella registrazione:

```sql
update public.profiles
set role = 'admin'
where id = (
  select id from auth.users
  where email = 'TUO_INDIRIZZO_EMAIL'
);
```

Dopo aver aggiornato il ruolo, esci dall'app e accedi di nuovo. Gli altri account registrati avranno il ruolo `player`.

## 3. Avvio in locale

Copia `.env.example` in un file chiamato `.env` e inserisci i valori del progetto Supabase:

```env
VITE_SUPABASE_URL=https://YOUR_PROJECT_ID.supabase.co
VITE_SUPABASE_ANON_KEY=YOUR_SUPABASE_ANON_KEY
```

Poi esegui:

```bash
npm install
npm run dev
```

## 4. Pubblicazione su GitHub Pages

Il repository contiene già il workflow `.github/workflows/deploy.yml`.

1. Apri il repository su GitHub → **Settings → Pages**.
2. In **Build and deployment**, imposta **Source: GitHub Actions**.
3. Apri **Settings → Secrets and variables → Actions → Variables** e crea queste due variabili:
   - `VITE_SUPABASE_URL`: il Project URL di Supabase.
   - `VITE_SUPABASE_ANON_KEY`: la chiave anon/public di Supabase.
4. Vai in **Actions** e controlla il workflow **Deploy NostraTopus to GitHub Pages**. A ogni push sul branch `main`, il sito verrà ricostruito e pubblicato.

L'indirizzo previsto del sito sarà:
`https://ferdinandofiorentino93-svg.github.io/NostraTopus/`

## Nota sulla sicurezza

La chiave anon/public di Supabase è destinata all'uso nel browser e può essere presente nel bundle. La sicurezza dei dati dipende dalle policy RLS incluse nello schema. Non pubblicare mai password, token privati o la chiave `service_role`.
