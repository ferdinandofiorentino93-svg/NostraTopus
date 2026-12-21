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


## App Android (APK)

NostraTopus può essere compilato anche come app Android con Capacitor, riutilizzando la stessa interfaccia React e lo stesso progetto Supabase.

### Requisiti per compilare in locale

- Node.js 22 o superiore.
- Android Studio 2025.2.1 o superiore.
- Android SDK API 36 e Java 21 (Android Studio include il JDK richiesto).

### Creazione del progetto Android

Dopo `npm install`, esegui una sola volta:

```bash
npm run android:init
```

Per aggiornare il progetto Android dopo modifiche al sito:

```bash
npm run android:sync
```

Per aprirlo in Android Studio:

```bash
npm run android:open
```

La cartella `android/` viene generata localmente da Capacitor e non viene versionata; il workflow GitHub la ricrea a ogni build.

### APK automatico

Il workflow **Build NostraTopus Android APK** compila un APK di debug su ogni pull request che modifica l'app e dopo le modifiche pertinenti su `main`. Il file `NostraTopus-debug.apk` è disponibile come artifact della relativa esecuzione GitHub Actions per 14 giorni. È firmato con la chiave debug automatica e può essere installato per i test; non è ancora una release firmata per Google Play.

### Memoria delle immagini

Nell'app Android la cache delle immagini usa il profilo WebView locale, isolato dagli altri browser e dalle altre app sul dispositivo. Mantiene la cache per account già introdotta nel Service Worker, con limite di 220 MiB e pulizia al logout. Il bucket Supabase resta privato; autenticazione, dati di gioco e operazioni online continuano a usare Supabase.

## Monitor dei consumi Supabase

Il pannello **Admin → Consumi Supabase** legge il ciclo di fatturazione e le quote incluse dalla Management API ufficiale. Per abilitarlo:

1. Crea un token personale Supabase con accesso limitato all'organizzazione NostraTopus e autorizzazione di sola lettura **billing_read**.
2. Nel progetto Supabase apri **Edge Functions → Secrets** e aggiungi `NOSTRATOPUS_MANAGEMENT_API_TOKEN`.
3. Apri il pannello Admin e premi **Aggiorna**.

Il token è letto esclusivamente dalla Edge Function `nostratopus-usage-monitor`, che verifica la sessione e il ruolo amministratore prima di interrogare la Management API. Non viene inserito nel client o nel bundle Android. I contatori di utilizzo della Management API sono attualmente sperimentali e possono essere soggetti a modifiche.


Nota permessi Management API: l'endpoint di sottoscrizione richiede `organizations:read` e `billing_read`. Gli endpoint dei meter richiedono `billing_read` oppure `organization_admin_read` insieme a `analytics_usage_read`. Il PAT deve includere l'organizzazione come risorsa, non soltanto il singolo progetto.


### Monitor consumi: periodo alternativo

L'endpoint Supabase per la sottoscrizione organizzativa è in Alpha e, per l'organizzazione NostraTopus, ha restituito `This endpoint is not available yet`. Il monitor usa quindi gli endpoint separati dei meter e confronta i valori degli ultimi 30 giorni con le quote del piano Free pubblicate da Supabase. Il periodo mobile non coincide necessariamente con il ciclo ufficiale di fatturazione. Le quote egress, storage, invocazioni, MAU e Realtime sono organizzative; database size è filtrato sul progetto NostraTopus.


### Monitor consumi: modalità compatibile
I meter di Management API v2 e la sottoscrizione hanno restituito `403 Forbidden` con descrizione `This endpoint is not available yet` per l'organizzazione NostraTopus. Il monitor non usa più tali endpoint.
- Database size: misurato via `pg_database_size()` nel progetto NostraTopus.
- Storage size: somma delle dimensioni in `storage.objects` nel progetto NostraTopus.
- La quota Database Free è per progetto (500 MB); la quota Storage è organizzativa (1 GB), quindi il numero Storage locale è mostrato come limite minimo e non totale se altri progetti contengono file.
- Per i contatori API, il monitor prova gli endpoint Management API v1 documentati `usage.api-counts` e `usage.api-requests-count`.
- Per Egress, MAU, invocazioni Edge e Realtime, il link alla pagina Usage ufficiale dell'organizzazione resta la fonte autorevole.

### APK Android Release firmata

Il workflow manuale **Build NostraTopus Signed Release APK** produce una APK Release firmata con una chiave privata persistente. Non usa la debug key effimera di GitHub Actions e non parte automaticamente a ogni push.

Prima del primo avvio, creare una chiave di distribuzione su un computer fidato:

```powershell
keytool -genkeypair -v -keystore nostratopus-release.jks -storetype JKS -alias nostratopus -keyalg RSA -keysize 2048 -validity 10000
```

Conservare il file JKS e le password in almeno due copie sicure. Non caricare mai il file JKS nel repository, non inviarlo in chat e non perderlo: gli aggiornamenti installabili sopra questa Release devono essere firmati con la stessa chiave.

In PowerShell, convertire il keystore in Base64:

```powershell
[Convert]::ToBase64String([IO.File]::ReadAllBytes("nostratopus-release.jks")) | Set-Clipboard
```

In GitHub aprire **Settings → Secrets and variables → Actions** e creare questi quattro Repository secrets:

- `ANDROID_KEYSTORE_BASE64`: stringa Base64 copiata dagli appunti.
- `ANDROID_KEYSTORE_PASSWORD`: password del keystore.
- `ANDROID_KEY_ALIAS`: `nostratopus`.
- `ANDROID_KEY_PASSWORD`: password della chiave (se richiesta separatamente).

Dopo aver salvato i secrets, aprire **Actions → Build NostraTopus Signed Release APK → Run workflow**. L'artefatto firmato viene caricato come `NostraTopus-Android-release-signed`; il workflow verifica la firma con `apksigner` e pubblica anche il checksum SHA-256.

La chiave privata viene decodificata soltanto sul runner temporaneo di GitHub Actions, non è committata e non viene inclusa nell'artefatto.

**Passaggio da Debug a Release:** la APK Debug è firmata con una chiave diversa. Android potrebbe quindi richiedere la disinstallazione della Debug prima di installare la Release. La disinstallazione elimina sessione e cache locale sul telefono; i dati di gioco salvati su Supabase restano online. Prima di procedere, assicurarsi di conoscere le credenziali di accesso.
