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

function getMetricTone(percent) {
  if (!Number.isFinite(percent)) return "";
  if (percent >= 90) return "is-danger";
  if (percent >= 70) return "is-warning";
  return "";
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
    <section className="panel supabase-usage-panel" aria-label="Monitor consumi Supabase">
      <div className="supabase-usage-heading">
        <div>
          <p className="eyebrow">STATO DEL PIANO · MONITORAGGIO</p>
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
          I valori database e Storage qui sotto restano misurati normalmente. Il report orario usa separatamente un indicatore parziale dai log gateway.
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
  );
}
