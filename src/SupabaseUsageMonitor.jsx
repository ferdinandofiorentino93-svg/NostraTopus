import { useCallback, useEffect, useMemo, useState } from "react";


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

function LocalClientTrafficPanel({ supabase }) {
  const [range, setRange] = useState("24h");
  const [rows, setRows] = useState([]);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [refreshedAt, setRefreshedAt] = useState(null);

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
      const end = new Date();
      const start = new Date(end.getTime() - rangeMs);
      const { data, error: queryError } = await supabase.rpc(
        "nostratopus_admin_client_traffic_summary",
        { p_start: start.toISOString(), p_end: end.toISOString() }
      );
      if (queryError) throw queryError;
      setRows(Array.isArray(data) ? data : []);
      setRefreshedAt(end);
    } catch (caught) {
      setError(caught?.message || "Non è stato possibile leggere il contatore condiviso.");
    } finally {
      setLoading(false);
    }
  }, [supabase, range]);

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
    <section className="panel nt-client-traffic-panel" aria-label="Contatore condiviso traffico dispositivi NostraTopus">
      <div className="nt-egress-heading">
        <div>
          <p className="eyebrow">CONTATORE LOCALE · ARCHIVIO CONDIVISO</p>
          <h2>Traffico totale dei dispositivi</h2>
          <p>Byte di contenuto ricevuti e inviati da tutti i dispositivi che hanno aggiornato NostraTopus.</p>
        </div>
        <button type="button" className="ghost refresh-button" onClick={refresh} disabled={loading}>
          {loading ? "Lettura…" : "↻ Aggiorna"}
        </button>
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
                  <td>{item.source === "image" ? "Immagini" : "API e dati"}</td>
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
            <thead><tr><th>Servizio</th><th>Download</th><th>Upload</th><th>Richieste</th></tr></thead>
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
        <summary>Dettaglio orario · ultime 24 ore dell'intervallo</summary>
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
        Conteggio eseguito sui dispositivi e sincronizzato in riepiloghi cumulativi con il database NostraTopus. Le letture dalla cache locale non sono conteggiate come traffico di rete. Sono conteggiati i corpi delle risposte Supabase (API) e le immagini consegnate dal Service Worker; l'overhead HTTP/TLS e i frame Realtime WebSocket non sono inclusi. I piccoli invii del contatore sono esclusi dal conteggio per evitare ricorsione.
      </p>
    </section>
  );
}

export default function SupabaseUsageMonitor({ supabase }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const refresh = useCallback(async () => {
    if (!supabase) {
      setError("Connessione Supabase non disponibile.");
      return;
    }
    setLoading(true);
    setError("");
    try {
      const result = await supabase.functions.invoke("nostratopus-usage-monitor");
      if (result.error) {
        const message = result.error.message || "Impossibile leggere i consumi.";
        throw new Error(message);
      }
      if (!result.data?.ok) {
        if (result.data?.code === "MANAGEMENT_TOKEN_MISSING") {
          setData(result.data);
          return;
        }
        throw new Error(result.data?.message || "Risposta non valida dal monitor Supabase.");
      }
      setData(result.data);
    } catch (caught) {
      setError(caught?.message || "Errore durante l'aggiornamento dei consumi.");
    } finally {
      setLoading(false);
    }
  }, [supabase]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const metrics = useMemo(() => {
    const rows = Array.isArray(data?.metrics) ? [...data.metrics] : [];
    return rows.sort((a, b) => {
      const aPriority = a.meter === "egress" ? 0 : 1;
      const bPriority = b.meter === "egress" ? 0 : 1;
      if (aPriority !== bPriority) return aPriority - bPriority;
      return String(a.displayName || "").localeCompare(String(b.displayName || ""), "it");
    });
  }, [data]);

  return (
    <>
      <LocalClientTrafficPanel supabase={supabase} />
      <section className="panel supabase-usage-panel" aria-label="Consumi e quote ufficiali Supabase">
        <div className="supabase-usage-heading">
          <div>
            <p className="eyebrow">STATO DEL PIANO · METER UFFICIALE</p>
            <h2>Consumi Supabase</h2>
            <p>Misure ufficiali di Egress cached/uncached nel ciclo di fatturazione, insieme a database e Storage.</p>
          </div>
          <button type="button" className="ghost refresh-button" onClick={refresh} disabled={loading}>
            {loading ? "Lettura…" : "↻ Aggiorna"}
          </button>
        </div>

        {loading && !data && !error && <div className="loading-panel">Sto leggendo i consumi da Supabase…</div>}
        {error && <p className="supabase-usage-error" role="alert">{error}</p>}

        {data?.code === "MANAGEMENT_TOKEN_MISSING" && (
          <div className="supabase-usage-setup">
            <strong>Configurazione necessaria per leggere i consumi reali.</strong>
            <ol>
              <li>Crea un token personale con accesso all'organizzazione NostraTopus e autorizzazioni <code>Organizations → Read only</code> (<code>organizations:read</code>) e <code>Organization Billing And Invoices → Read only</code> (<code>billing_read</code>).</li>
              <li>Nel progetto Supabase apri <strong>Edge Functions → Secrets</strong>.</li>
              <li>Aggiungi il segreto <code>NOSTRATOPUS_MANAGEMENT_API_TOKEN</code> con il valore del token.</li>
              <li>Torna qui e premi <strong>Aggiorna</strong>.</li>
            </ol>
            <p>Il token rimane sul server Supabase: non viene inserito nell'APK, nel browser o nel repository.</p>
          </div>
        )}

        {data?.ok && (
          <>
            {data?.egressUnavailable && (
              <p className="supabase-usage-error" role="status">
                Egress cached/uncached non disponibile tramite la Management API: {data.egressError}
                <br />
                I valori database e Storage qui sotto restano misurati normalmente. Il contatore indipendente è mostrato nel pannello separato.
              </p>
            )}

            <div className="supabase-usage-meta">
              <span>Piano: <strong>{data.planName || data.planId || "—"}</strong></span>
              <span>Contatori disponibili: <strong>{data.availableCount ?? metrics.filter((metric) => !metric.error).length}/{metrics.length}</strong></span>
              <span>Periodo di riferimento: ciclo di fatturazione corrente</span>
              <span>Aggiornato: {formatDate(data.refreshedAt)}</span>
            </div>

            {metrics.length > 0 ? (
              <div className="supabase-usage-grid">
                {metrics.map((metric, index) => {
                  const percent = metric.percent === null || metric.percent === undefined ? Number.NaN : Number(metric.percent);
                  const tone = getMetricTone(percent);
                  const progress = Number.isFinite(percent) ? Math.min(100, Math.max(0, percent)) : 0;
                  return (
                    <article className={`supabase-usage-card ${tone}`} key={metric.key || `${metric.meter}-${metric.variant || "all"}-${index}`}>
                      <h3>{metric.displayName}{metric.variantLabel ? ` · ${metric.variantLabel}` : ""}</h3>
                      {metric.error ? (
                        <p className="supabase-usage-error">Dato non disponibile: {metric.error}</p>
                      ) : (
                        <>
                          <div className="usage-values">
                            <strong>{formatQuantity(metric.used)}</strong>
                            <span>/ {formatQuantity(metric.quota)} {metric.unit}</span>
                          </div>
                          <div className="supabase-usage-progress" aria-label={`Consumo ${Number.isFinite(percent) ? formatQuantity(percent) + "%" : "non disponibile"}`}>
                            <span style={{ width: `${progress}%` }} />
                          </div>
                          <p className="supabase-usage-footnote">
                            {Number.isFinite(percent) ? `${formatQuantity(percent)}% della quota inclusa` : "Quota non confrontabile"}
                            {metric.scopeLabel ? ` · ${metric.scopeLabel}` : metric.scope ? ` · ${metric.scope === "project" ? "per progetto" : "organizzazione"}` : ""}
                          </p>
                        </>
                      )}
                    </article>
                  );
                })}
              </div>
            ) : (
              <p className="supabase-usage-note">Supabase non ha restituito quote incluse leggibili per questo piano.</p>
            )}

            <div className="supabase-usage-meta">
              <span>Oggetti Storage rilevati nel progetto: <strong>{formatQuantity(data.storageObjectCount ?? 0)}</strong></span>
            </div>
            <p className="supabase-usage-note">
              {data.note || "Egress viene misurato tramite il meter ufficiale Supabase del ciclo di fatturazione corrente."}
            </p>
            <p className="supabase-usage-note">
              I valori Egress di fatturazione sono letti dal meter ufficiale dell'organizzazione e comprendono tutti i servizi Supabase. Il riquadro "Egress totale · NostraTopus" isola invece il solo progetto e confronta cached + uncached con l'obiettivo operativo di 5 GB complessivi.
              <a href="https://supabase.com/dashboard/org/_/usage" target="_blank" rel="noreferrer"> Apri Supabase → Usage</a>.
            </p>
            {data.activityStats && (
              <details className="supabase-usage-activity">
                <summary>Attività API (Management API v1)</summary>
                <pre>{JSON.stringify(data.activityStats, null, 2)}</pre>
              </details>
            )}
          </>
        )}
      </section>
    </>
  );
}
