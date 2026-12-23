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

function GatewayEgressPanel({ supabase }) {
  const [data, setData] = useState(null);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);

  const refresh = useCallback(async () => {
    if (!supabaseEgressGatewayUrl) {
      setError("Gateway Egress non ancora configurato per questa versione dell'app.");
      return;
    }
    if (!supabase) {
      setError("Connessione Supabase non disponibile.");
      return;
    }

    setLoading(true);
    setError("");
    try {
      const { data: sessionData, error: sessionError } = await supabase.auth.getSession();
      if (sessionError) throw sessionError;
      const accessToken = sessionData?.session?.access_token;
      if (!accessToken) throw new Error("Sessione non valida. Accedi nuovamente.");

      const response = await fetch(`${supabaseEgressGatewayUrl}/_nt/metrics?range=24h`, {
        method: "GET",
        headers: {
          apikey: supabasePublishableKey,
          Authorization: `Bearer ${accessToken}`,
          Accept: "application/json"
        },
        cache: "no-store"
      });
      const payload = await response.json().catch(() => null);
      if (!response.ok || !payload?.ok) {
        throw new Error(payload?.error || `Lettura del contatore non riuscita (HTTP ${response.status}).`);
      }
      setData(payload);
    } catch (caught) {
      setError(caught?.message || "Errore durante la lettura del contatore Egress.");
    } finally {
      setLoading(false);
    }
  }, [supabase]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const services = useMemo(() => Array.isArray(data?.byService) ? data.byService : [], [data]);
  const hours = useMemo(
    () => (Array.isArray(data?.byHour) ? data.byHour.slice(-24).reverse() : []),
    [data]
  );

  return (
    <section className="panel nt-egress-panel" aria-label="Contatore Egress NostraTopus">
      <div className="nt-egress-heading">
        <div>
          <p className="eyebrow">CONTATORE INDIPENDENTE · GATEWAY</p>
          <h2>Egress misurato da NostraTopus</h2>
          <p>Byte delle risposte HTTP provenienti da Supabase e messaggi Realtime diretti ai dispositivi, nelle ultime 24 ore.</p>
        </div>
        <button type="button" className="ghost refresh-button" onClick={refresh} disabled={loading}>
          {loading ? "Lettura…" : "↻ Aggiorna"}
        </button>
      </div>

      {loading && !data && !error && <div className="loading-panel">Sto leggendo il contatore del gateway…</div>}
      {error && <p className="supabase-usage-error" role="alert">{error}</p>}

      {data && (
        <>
          <div className="nt-egress-total">
            <span>Traffico misurato nelle ultime 24 ore</span>
            <strong>{formatBytes(data.totals?.responseBytes)}</strong>
            <small>{formatQuantity(data.totals?.requests)} richieste e messaggi contabilizzati · aggiornato {formatDate(data.measuredAt)}</small>
          </div>

          <div className="nt-egress-breakdown">
            <article>
              <span>Cached · CDN Supabase</span>
              <strong>{formatBytes(data.totals?.cachedBytes)}</strong>
            </article>
            <article>
              <span>Uncached · Supabase</span>
              <strong>{formatBytes(data.totals?.uncachedBytes)}</strong>
            </article>
            <article>
              <span>Stato cache non identificato</span>
              <strong>{formatBytes(data.totals?.unknownCacheBytes)}</strong>
            </article>
          </div>

          <div className="nt-egress-subheading">
            <h3>Consumo per servizio</h3>
            <span>{services.length} categorie</span>
          </div>
          {services.length ? (
            <div className="nt-egress-table-wrap">
              <table className="nt-egress-table">
                <thead>
                  <tr><th>Servizio</th><th>Byte misurati</th><th>Richieste / messaggi</th></tr>
                </thead>
                <tbody>
                  {services.map((service) => (
                    <tr key={service.service}>
                      <td>{SERVICE_LABELS[service.service] || service.service}</td>
                      <td>{formatBytes(service.responseBytes)}</td>
                      <td>{formatQuantity(service.requests)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : <p className="supabase-usage-note">Non sono ancora presenti misurazioni in questo intervallo.</p>}

          <details className="nt-egress-hourly">
            <summary>Dettaglio orario · ultime 24 ore</summary>
            {hours.length ? (
              <div className="nt-egress-hour-list">
                {hours.map((hour) => (
                  <div key={hour.hourStart}>
                    <span>{formatDate(hour.hourStart)}</span>
                    <strong>{formatBytes(hour.responseBytes)}</strong>
                  </div>
                ))}
              </div>
            ) : <p className="supabase-usage-note">Nessun dato orario disponibile.</p>}
          </details>
        </>
      )}

      <p className="supabase-usage-note">
        Misurazione indipendente del payload dei corpi HTTP e dei messaggi Realtime in uscita da Supabase, quando attraversano il gateway NostraTopus o il Worker immagini. Non include header HTTP, overhead TLS/protocollo, traffico non instradato attraverso questi Worker o download serviti direttamente dalle cache del browser. I frame Realtime vengono contabilizzati a gruppi (al massimo 32 messaggi, 64 KB o 5 minuti tra uno scarico e l’altro) per limitare le scritture. Il risultato è un indicatore operativo e non sostituisce il contatore ufficiale di fatturazione Supabase.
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
      <GatewayEgressPanel supabase={supabase} />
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
