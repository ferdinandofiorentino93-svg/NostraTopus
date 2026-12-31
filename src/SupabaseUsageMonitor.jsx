import { useCallback, useEffect, useMemo, useState } from "react";
import { supabaseEgressGatewayUrl, supabasePublishableKey } from "./lib/supabase";


function formatQuantity(value) {
  if (value === null || value === undefined || value === "") return "—";
  if (!Number.isFinite(Number(value))) return "—";
  return new Intl.NumberFormat("it-IT", { maximumFractionDigits: 2 }).format(Number(value));
}

function formatDate(value) {
  if (!value) return "—";
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "—";
  return date.toLocaleString("it-IT", { dateStyle: "medium", timeStyle: "short" });
}

function formatBytes(value) {
  const bytes = Math.max(0, Number(value) || 0);
  if (bytes < 1000) return `${formatQuantity(bytes)} B`;
  if (bytes < 1_000_000) return `${formatQuantity(bytes / 1000)} KB`;
  if (bytes < 1_000_000_000) return `${formatQuantity(bytes / 1_000_000)} MB`;
  return `${formatQuantity(bytes / 1_000_000_000)} GB`;
}

function getMetricTone(percent) {
  if (!Number.isFinite(percent)) return "";
  if (percent >= 90) return "is-danger";
  if (percent >= 70) return "is-warning";
  return "";
}

const SERVICE_LABELS = {
  database: "Database / REST / GraphQL",
  storage: "Storage e immagini",
  auth: "Autenticazione",
  functions: "Edge Functions",
  realtime: "Realtime · messaggi verso i client",
  other: "Altri endpoint"
};


const SECURITY_CATEGORY_LABELS = {
  auth_failure: "Autenticazione",
  access_denied: "Accesso negato",
  rate_limited: "Rate limit",
  server_error: "Errore server"
};

function SecurityMonitorPanel({ supabase }) {
  const [range, setRange] = useState("24h");
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [refreshedAt, setRefreshedAt] = useState(null);

  const refresh = useCallback(async () => {
    if (!supabase) {
      setError("Connessione Supabase non disponibile.");
      return;
    }
    if (!supabaseEgressGatewayUrl) {
      setError("Gateway di monitoraggio non configurato in questa versione.");
      return;
    }

    setLoading(true);
    setError("");
    try {
      const sessionResult = await supabase.auth.getSession();
      if (sessionResult.error) throw sessionResult.error;
      const accessToken = sessionResult.data?.session?.access_token;
      if (!accessToken) throw new Error("Sessione non disponibile. Accedi nuovamente.");

      const gateway = supabaseEgressGatewayUrl.replace(/\\/$/, "");
      const response = await fetch(`${gateway}/_nt/security?range=${encodeURIComponent(range)}`, {
        method: "GET",
        headers: {
          apikey: supabasePublishableKey,
          Authorization: `Bearer ${accessToken}`,
          Accept: "application/json"
        },
        cache: "no-store"
      });
      const result = await response.json().catch(() => null);
      if (!response.ok || result?.ok !== true) {
        throw new Error(result?.error || `Monitoraggio non disponibile (HTTP ${response.status}).`);
      }
      setData(result);
      setRefreshedAt(new Date());
    } catch (caught) {
      setError(caught?.message || "Non è stato possibile leggere gli eventi di sicurezza.");
    } finally {
      setLoading(false);
    }
  }, [supabase, range]);

  useEffect(() => {
    refresh();
    const timer = window.setInterval(refresh, 60_000);
    return () => window.clearInterval(timer);
  }, [refresh]);

  const totals = data?.totals || {};
  const sources = Array.isArray(data?.bySource) ? data.bySource : [];
  const alerts = Array.isArray(data?.alerts) ? data.alerts : [];

  return (
    <section className="panel nt-egress-panel nt-security-monitor-panel" aria-label="Monitoraggio sicurezza NostraTopus">
      <div className="nt-egress-heading">
        <div>
          <p className="eyebrow">SICUREZZA · GATEWAY CLOUDFLARE</p>
          <h2>Monitoraggio accessi sospetti</h2>
          <p>Rileva raffiche di autenticazioni fallite, accessi negati e richieste bloccate dai limiti di frequenza.</p>
        </div>
        <button type="button" className="ghost refresh-button" onClick={refresh} disabled={loading}>
          {loading ? "Controllo…" : "↻ Aggiorna"}
        </button>
      </div>

      <div className="nt-egress-range-controls" role="group" aria-label="Intervallo del monitoraggio sicurezza">
        {[
          ["1h", "1 ora"],
          ["24h", "24 ore"],
          ["7d", "7 giorni"]
        ].map(([value, label]) => (
          <button
            key={value}
            type="button"
            className={range === value ? "primary" : "ghost"}
            aria-pressed={range === value}
            onClick={() => setRange(value)}
          >
            {label}
          </button>
        ))}
      </div>

      {error && <p className="supabase-usage-error" role="alert">{error}</p>}
      {loading && !data && !error && <div className="loading-panel">Sto leggendo gli eventi di sicurezza…</div>}
      {data && (
        <>
          <div className="nt-egress-breakdown">
            <article><span>Autenticazioni fallite</span><strong>{formatQuantity(totals.authFailures)}</strong></article>
            <article><span>Accessi negati</span><strong>{formatQuantity(totals.accessDenials)}</strong></article>
            <article><span>Richieste limitate</span><strong>{formatQuantity(totals.rateLimited)}</strong></article>
            <article><span>Errori server</span><strong>{formatQuantity(totals.serverErrors)}</strong></article>
          </div>

          <div className="nt-egress-subheading">
            <h3>Segnali da verificare · ultimi 10 minuti</h3>
            <span>{formatDate(refreshedAt)}</span>
          </div>
          {alerts.length ? (
            <div className="nt-security-alert-list">
              {alerts.map((alert, index) => (
                <p className="supabase-usage-error" role="status" key={alert.code + alert.source + index}>
                  <strong>{alert.message}</strong> {formatQuantity(alert.count)} eventi da {alert.source} in {alert.windowMinutes} minuti.
                </p>
              ))}
            </div>
          ) : (
            <p className="supabase-usage-note">Nessuna raffica che superi le soglie di allerta nell'ultima finestra di 10 minuti.</p>
          )}

          <div className="nt-egress-subheading">
            <h3>Reti con più eventi</h3>
            <span>{sources.length} sorgenti aggregate</span>
          </div>
          {sources.length ? (
            <div className="nt-egress-table-wrap">
              <table className="nt-egress-table">
                <thead>
                  <tr><th>Rete sorgente</th><th>Autenticazione</th><th>Accessi negati</th><th>Rate limit</th><th>Ultimo evento</th></tr>
                </thead>
                <tbody>
                  {sources.map((source) => (
                    <tr key={source.source}>
                      <td>{source.source === "unknown" ? "Non disponibile" : source.source}</td>
                      <td>{formatQuantity(source.authFailures)}</td>
                      <td>{formatQuantity(source.accessDenials)}</td>
                      <td>{formatQuantity(source.rateLimited)}</td>
                      <td>{formatDate(source.lastSeen)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="supabase-usage-note">Nessun evento di sicurezza registrato nell'intervallo selezionato.</p>
          )}
        </>
      )}

      <p className="supabase-usage-note">
        Copertura: richieste che transitano dal gateway Cloudflare. Per privacy viene registrata soltanto la rete parzializzata
        (IPv4 /24 o IPv6 /64), non l'IP completo, email, password, token o contenuto delle richieste. Conservazione: 7 giorni.
        Le soglie generano avvisi e non bloccano automaticamente gli utenti. Le chiamate dirette all'origine Supabase non passano da questo monitor.
      </p>
    </section>
  );
}

function LocalClientTrafficPanel({ supabase }) {
  const [range, setRange] = useState("24h");
  const [rows, setRows] = useState([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [refreshedAt, setRefreshedAt] = useState(null);
  const [counterResetAt, setCounterResetAt] = useState(null);
  const [resetBusy, setResetBusy] = useState(false);
  const [resetNotice, setResetNotice] = useState("");

  const refresh = useCallback(async () => {
    if (!supabase) {
      setError("Connessione Supabase non disponibile.");
      return;
    }
    const rangeMs = {
      "1h": 60 * 60 * 1000,
      "24h": 24 * 60 * 60 * 1000,
      "7d": 7 * 24 * 60 * 60 * 1000,
      "30d": 30 * 24 * 60 * 60 * 1000
    }[range];
    if (!rangeMs) return;

    setLoading(true);
    setError("");
    try {
      // The archive stores whole-hour buckets. Query aligned boundaries so
      // every bucket in the selected window is included exactly once.
      const endMs = Math.floor(Date.now() / 3_600_000) * 3_600_000 + 3_600_000;
      const end = new Date(endMs);
      const start = new Date(endMs - rangeMs);
      const [summaryResult, epochResult] = await Promise.all([
        supabase.rpc("nostratopus_admin_client_traffic_summary", {
          p_start: start.toISOString(), p_end: end.toISOString()
        }),
        supabase.rpc("nostratopus_client_traffic_epoch")
      ]);
      if (summaryResult.error) throw summaryResult.error;
      if (epochResult.error) throw epochResult.error;
      setRows(Array.isArray(summaryResult.data) ? summaryResult.data : []);
      setCounterResetAt(epochResult.data?.reset_at || null);
      setRefreshedAt(new Date());
    } catch (caught) {
      setError(caught?.message || "Non è stato possibile leggere il contatore condiviso.");
    } finally {
      setLoading(false);
    }
  }, [supabase, range]);

  const resetCounter = useCallback(async () => {
    if (!supabase || resetBusy || loading) return;
    const confirmed = window.confirm(
      "Vuoi azzerare il contatore condiviso del traffico?\\n\\nI dati aggregati attuali verranno rimossi dal pannello. Le vecchie code offline dei dispositivi saranno scartate, così la nuova misurazione partirà da questo momento. Questa operazione non modifica l'uso o la fatturazione registrati da Supabase."
    );
    if (!confirmed) return;

    setResetBusy(true);
    setError("");
    setResetNotice("");
    try {
      const { data, error: resetError } = await supabase.rpc("nostratopus_admin_client_traffic_reset");
      if (resetError) throw resetError;
      if (data?.ok !== true || !data?.epoch || !data?.reset_at) {
        throw new Error("Il server non ha confermato l'azzeramento del contatore.");
      }
      setRows([]);
      setCounterResetAt(data.reset_at);
      setRefreshedAt(new Date());
      setResetNotice("Contatore azzerato. Le nuove misurazioni partiranno da " + formatDate(data.reset_at) + ".");
    } catch (caught) {
      setError(caught?.message || "Non è stato possibile azzerare il contatore.");
    } finally {
      setResetBusy(false);
    }
  }, [supabase, resetBusy, loading]);

  useEffect(() => {
    refresh();
    const timer = window.setInterval(refresh, 60_000);
    return () => window.clearInterval(timer);
  }, [refresh]);

  const totals = useMemo(() => rows.reduce((acc, row) => {
    const bytes = Math.max(0, Number(row.total_bytes) || 0);
    const requests = Math.max(0, Number(row.request_count) || 0);
    if (row.direction === "download") acc.download += bytes;
    if (row.direction === "upload") acc.upload += bytes;
    acc.requests += requests;
    acc.usersPeak = Math.max(acc.usersPeak, Number(row.active_users) || 0);
    return acc;
  }, { download: 0, upload: 0, requests: 0, usersPeak: 0 }), [rows]);

  const byService = useMemo(() => {
    const grouped = new Map();
    rows.forEach((row) => {
      const key = row.service || "other";
      const current = grouped.get(key) || { service: key, download: 0, upload: 0, requests: 0 };
      const bytes = Math.max(0, Number(row.total_bytes) || 0);
      if (row.direction === "download") current.download += bytes;
      if (row.direction === "upload") current.upload += bytes;
      current.requests += Math.max(0, Number(row.request_count) || 0);
      grouped.set(key, current);
    });
    return [...grouped.values()].sort((a, b) => b.download + b.upload - a.download - a.upload);
  }, [rows]);

  const bySource = useMemo(() => {
    const grouped = new Map();
    rows.forEach((row) => {
      const key = row.source || "api";
      const current = grouped.get(key) || { source: key, download: 0, upload: 0 };
      const bytes = Math.max(0, Number(row.total_bytes) || 0);
      if (row.direction === "download") current.download += bytes;
      if (row.direction === "upload") current.upload += bytes;
      grouped.set(key, current);
    });
    return [...grouped.values()];
  }, [rows]);

  const byHour = useMemo(() => {
    const grouped = new Map();
    rows.forEach((row) => {
      const key = row.hour_start;
      const current = grouped.get(key) || { hour: key, download: 0, upload: 0 };
      const bytes = Math.max(0, Number(row.total_bytes) || 0);
      if (row.direction === "download") current.download += bytes;
      if (row.direction === "upload") current.upload += bytes;
      grouped.set(key, current);
    });
    return [...grouped.values()].sort((a, b) => new Date(a.hour) - new Date(b.hour)).slice(-24).reverse();
  }, [rows]);

  return (
    <section className="panel nt-egress-panel nt-client-traffic-panel" aria-label="Contatore condiviso traffico dispositivi NostraTopus">
      <div className="nt-egress-heading">
        <div>
          <p className="eyebrow">CONTATORE LOCALE · ARCHIVIO CONDIVISO</p>
          <h2>Traffico totale dei dispositivi</h2>
          <p>Byte di contenuto ricevuti e inviati da tutti i dispositivi che hanno aggiornato NostraTopus.</p>
        </div>
        <div className="nt-egress-header-actions">
          <button type="button" className="ghost refresh-button" onClick={refresh} disabled={loading || resetBusy}>
            {loading ? "Lettura…" : "↻ Aggiorna"}
          </button>
          <button type="button" className="ghost refresh-button nt-egress-reset-button" onClick={resetCounter} disabled={loading || resetBusy}>
            {resetBusy ? "Azzeramento…" : "Azzera contatore"}
          </button>
        </div>
      </div>

      <div className="nt-egress-range-controls" role="group" aria-label="Intervallo del contatore">
        {[
          ["1h", "1 ora"],
          ["24h", "24 ore"],
          ["7d", "7 giorni"],
          ["30d", "30 giorni"]
        ].map(([value, label]) => (
          <button
            key={value}
            type="button"
            className={range === value ? "primary" : "ghost"}
            aria-pressed={range === value}
            onClick={() => setRange(value)}
          >
            {label}
          </button>
        ))}
      </div>

      {error && <p className="supabase-usage-error" role="alert">{error}</p>}
      {resetNotice && <p className="supabase-usage-note nt-egress-reset-notice" role="status">{resetNotice}</p>}
      {counterResetAt && <p className="supabase-usage-note">Misurazione del contatore a partire da: <strong>{formatDate(counterResetAt)}</strong></p>}
      {loading && !rows.length && !error && <div className="loading-panel">Sto leggendo i conteggi dei dispositivi…</div>}

      <div className="nt-egress-breakdown">
        <article>
          <span>Download complessivi</span>
          <strong>{formatBytes(totals.download)}</strong>
        </article>
        <article>
          <span>Upload complessivi</span>
          <strong>{formatBytes(totals.upload)}</strong>
        </article>
        <article>
          <span>Richieste contabilizzate</span>
          <strong>{formatQuantity(totals.requests)}</strong>
        </article>
      </div>

      <div className="nt-egress-subheading">
        <h3>Traffico per provenienza</h3>
        <span>{formatDate(refreshedAt)}</span>
      </div>
      {bySource.length ? (
        <div className="nt-egress-table-wrap">
          <table className="nt-egress-table">
            <thead><tr><th>Origine</th><th>Download</th><th>Upload</th></tr></thead>
            <tbody>
              {bySource.map((item) => (
                <tr key={item.source}>
                  <td>{item.source === "image" ? "Immagini" : "API e Realtime"}</td>
                  <td>{formatBytes(item.download)}</td>
                  <td>{formatBytes(item.upload)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : <p className="supabase-usage-note">Nessun dispositivo ha ancora inviato misurazioni in questo intervallo. I dati inizieranno ad arrivare quando gli utenti apriranno la versione aggiornata.</p>}

      <div className="nt-egress-subheading">
        <h3>Traffico per servizio</h3>
        <span>{byService.length} categorie</span>
      </div>
      {byService.length ? (
        <div className="nt-egress-table-wrap">
          <table className="nt-egress-table">
            <thead><tr><th>Servizio</th><th>Download</th><th>Upload</th><th>Eventi</th></tr></thead>
            <tbody>
              {byService.map((item) => (
                <tr key={item.service}>
                  <td>{SERVICE_LABELS[item.service] || item.service}</td>
                  <td>{formatBytes(item.download)}</td>
                  <td>{formatBytes(item.upload)}</td>
                  <td>{formatQuantity(item.requests)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}

      <details className="nt-egress-hourly">
        <summary>Dettaglio orario · ultime 24 fasce</summary>
        {byHour.length ? (
          <div className="nt-egress-hour-list">
            {byHour.map((hour) => (
              <div key={hour.hour}>
                <span>{formatDate(hour.hour)}</span>
                <strong>↓ {formatBytes(hour.download)} · ↑ {formatBytes(hour.upload)}</strong>
              </div>
            ))}
          </div>
        ) : <p className="supabase-usage-note">Nessun dato orario disponibile.</p>}
      </details>

      <p className="supabase-usage-note">
        Conteggio locale sui dispositivi, aggregato nel database NostraTopus ogni 5 minuti. Sono inclusi i corpi delle risposte API Supabase, i byte dei payload inviati, i frame applicativi Realtime WebSocket e le immagini Storage osservate dal Service Worker. Le immagini lette dalla cache privata locale non sono conteggiate come traffico di rete; il comportamento delle cache HTTP del browser può variare. Non sono inclusi header HTTP, overhead TCP/TLS o altri byte di protocollo; i campi multipart di upload sono stimati. Gli invii del contatore sono esclusi per evitare ricorsione.
      </p>
    </section>
  );
}

export default function SupabaseUsageMonitor({ supabase }) {
  return (
    <>
      <SecurityMonitorPanel supabase={supabase} />
      <LocalClientTrafficPanel supabase={supabase} />
    </>
  );
}
