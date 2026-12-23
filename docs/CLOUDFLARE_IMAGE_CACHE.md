# Cache globale delle immagini NostraTopus

## Obiettivo

Il Worker mette una cache Cloudflare gerarchica davanti agli URL firmati del bucket privato `collectible-cards`.

Usa **Workers Cache**, non `caches.default` / Cache API: Workers Cache consulta automaticamente il livello inferiore e quello superiore condiviso prima di eseguire il codice Worker. Un'immagine già presente nel livello superiore può essere consegnata a un altro POP senza un nuovo fetch a Supabase.

## Sicurezza e chiavi di cache

- Il bucket Supabase resta privato.
- Il Worker non contiene chiavi Supabase, `service_role`, credenziali utente o segreti.
- L'app continua a chiamare `shared-collectible-image-urls`: la funzione esegue il controllo RLS / accesso marketplace e restituisce l'URL firmato canonico già condiviso per quel percorso.
- Il Worker accetta solo GET/HEAD, un solo parametro `token`, il bucket `collectible-cards` e immagini WebP/AVIF/JPEG/PNG. L'origine è fissata al progetto Supabase.
- Il token firmato resta parte della chiave cache. Grazie alla tabella `collectible_asset_signed_url_cache`, gli utenti autorizzati ricevono lo stesso URL/token per lo stesso asset e possono condividere la stessa entry globale. Token diversi non condividono la cache.
- Il TTL è al massimo 6 ore e viene sempre fermato almeno 2 minuti prima della scadenza JWT. Le risposte non valide, parziali o non immagine non vengono memorizzate.
- Un URL firmato è una credenziale bearer: chiunque ne ottenga uno può utilizzarlo fino alla sua scadenza. La cache non amplia la finestra di validità del token.

La cache locale per utente del Service Worker Android continua a usare il medesimo percorso asset; la modalità offline non viene rimossa.

## 1. Preparare Cloudflare

1. Accedi al dashboard Cloudflare e verifica che il tuo account abbia attivo un sottodominio `workers.dev`. Per la prima prova non serve un dominio personalizzato.
2. Crea un API Token account-scoped usando il template Cloudflare **Edit Cloudflare Workers** per l'account NostraTopus. Non usare un Global API Key: il template include i permessi di scrittura Worker richiesti dal deploy e le letture account necessarie a Wrangler.
3. Copia l'Account ID Cloudflare.
4. Nel repository GitHub apri **Settings → Secrets and variables → Actions → Secrets** e crea `CLOUDFLARE_API_TOKEN` e `CLOUDFLARE_ACCOUNT_ID`.

## 2. Pubblicare il Worker

Apri **Actions → Deploy NostraTopus Cloudflare Image Cache → Run workflow**.

Il workflow usa Wrangler 4.69.0 o superiore e pubblica il Worker `nostratopus-image-cache`. Nell'output del deploy copia l'URL HTTPS `workers.dev` assegnato, senza percorso finale.

## 3. Attivare il proxy nell'app

In **Settings → Secrets and variables → Actions → Variables** crea la variabile `VITE_IMAGE_CACHE_WORKER_URL` con l'URL base HTTPS del Worker (per esempio `https://nostratopus-image-cache.<account-subdomain>.workers.dev`).

Poi esegui **Deploy NostraTopus to GitHub Pages** e **Build NostraTopus Android APK** per ricostruire entrambe le versioni.

La variabile è opzionale. Se è vuota, l'app usa direttamente gli URL Supabase; non è necessario cambiare bucket, RLS o Edge Function.

## 4. Verifica

1. Apri una carta e copia l'URL firmato trasformato nel dominio Worker.
2. Richiedi due volte lo stesso URL completo, incluso il medesimo `token`.
3. Controlla `CF-Cache-Status`: la prima richiesta dovrebbe essere `MISS`, le successive `HIT`. Ripeti da un POP diverso: al primo MISS locale il livello superiore dovrebbe poter fornire la stessa risposta.
4. `/healthz` restituisce lo stato del servizio e non viene memorizzato.

Non confrontare URL con token differenti: sono volutamente chiavi cache diverse.

## 5. Aggiornamenti immagini e rollback

Il TTL massimo di 6 ore limita la permanenza di una vecchia immagine quando un oggetto viene sostituito mantenendo lo stesso percorso. Il flusso amministrativo attuale normalmente crea nuovi percorsi per le nuove immagini, che generano nuove chiavi cache.

Per disattivare temporaneamente il proxy, rimuovi `VITE_IMAGE_CACHE_WORKER_URL` dalle GitHub Actions Variables e ricostruisci web e APK. L'app torna a usare Supabase direttamente. Non eliminare la funzione di URL firmati né rendere pubblico il bucket.

## Note operative

- Workers Cache è distinta dalla Cache API locale dei Worker. Non sostituire `[cache] enabled = true` con `caches.default.put()`: quest'ultima non fornisce la cache gerarchica.
- Il deploy richiede credenziali Cloudflare configurate nei GitHub Actions Secrets. Il codice in repository da solo non attiva ancora il proxy.
- Workers Cache non aggiunge una tariffa separata, ma ogni richiesta al Worker, anche un cache HIT, conta come richiesta Workers standard; il CPU time viene conteggiato soltanto quando il Worker viene eseguito. Verificare le quote del proprio piano prima di aumentare il traffico.
