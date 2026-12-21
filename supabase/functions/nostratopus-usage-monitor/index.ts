import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Cache-Control": "no-store"
};

const PROJECT_REF = "fwnayovvcdqrxtlkpevf";
const ORGANIZATION_SLUG = "iqkkwfwjjokigtrfymxx";
const MANAGEMENT_API = "https://api.supabase.com";
const WINDOW_DAYS = 30;

// Current published Supabase Free-plan allowances. Some are organization-wide;
// database size is a per-project allowance.
const FREE_METERS: Record<string, {
  quota: number;
  unit: string;
  displayName: string;
  divisor: number;
  projectScoped?: boolean;
}> = {
  egress: { quota: 5, unit: "GB", displayName: "Egress", divisor: 1_000_000_000 },
  database_size: { quota: 500, unit: "MB", displayName: "Database size · NostraTopus", divisor: 1_000_000, projectScoped: true },
  storage_size: { quota: 1, unit: "GB", displayName: "Storage size", divisor: 1_000_000_000 },
  function_invocations: { quota: 500_000, unit: "invocazioni", displayName: "Edge Function invocations", divisor: 1 },
  monthly_active_users: { quota: 50_000, unit: "utenti", displayName: "Monthly active users", divisor: 1 },
  realtime_messages: { quota: 2_000_000, unit: "messaggi", displayName: "Realtime messages", divisor: 1 },
  realtime_peak_connections: { quota: 200, unit: "connessioni", displayName: "Realtime peak connections", divisor: 1 }
};

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" }
  });
}

async function managementGet(url: string, token: string, label: string) {
  const response = await fetch(url, {
    method: "GET",
    headers: { "Authorization": `Bearer ${token}`, "Accept": "application/json" }
  });
  const responseText = await response.text();
  let payload: any = null;
  try { payload = responseText ? JSON.parse(responseText) : null; } catch { payload = responseText; }
  if (!response.ok) {
    const detail = payload?.message || payload?.description || payload?.error_description || payload?.error || payload;
    const printable = typeof detail === "string" ? detail : JSON.stringify(detail);
    console.error(JSON.stringify({
      event: "usage_meter_api_error",
      endpoint: label,
      status: response.status,
      detail: String(printable || "No response details").slice(0, 400)
    }));
    throw new Error(`${label}: HTTP ${response.status} · ${String(printable || "dettaglio non disponibile").slice(0, 260)}`);
  }
  return payload;
}

function firstObject<T>(value: T | T[] | null | undefined): T | null {
  if (Array.isArray(value)) return value[0] ?? null;
  return value ?? null;
}

Deno.serve(async (request: Request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") {
    return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", message: "Metodo non supportato." }, 405);
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const supabaseAnonKey = Deno.env.get("SUPABASE_ANON_KEY") || Deno.env.get("SUPABASE_PUBLISHABLE_KEY");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const authorization = request.headers.get("Authorization");
  if (!supabaseUrl || !supabaseAnonKey || !serviceRoleKey || !authorization) {
    return jsonResponse({ ok: false, code: "AUTH_CONFIGURATION_ERROR", message: "Configurazione di autenticazione non disponibile." }, 500);
  }

  try {
    const userResponse = await fetch(`${supabaseUrl}/auth/v1/user`, {
      headers: { "apikey": supabaseAnonKey, "Authorization": authorization }
    });
    if (!userResponse.ok) {
      return jsonResponse({ ok: false, code: "UNAUTHENTICATED", message: "Sessione non valida. Accedi di nuovo." }, 401);
    }
    const user = await userResponse.json();
    if (!user?.id) {
      return jsonResponse({ ok: false, code: "UNAUTHENTICATED", message: "Utente non riconosciuto." }, 401);
    }

    const profileUrl = new URL(`${supabaseUrl}/rest/v1/profiles`);
    profileUrl.searchParams.set("id", `eq.${user.id}`);
    profileUrl.searchParams.set("select", "role");
    profileUrl.searchParams.set("limit", "1");
    const profileResponse = await fetch(profileUrl, {
      headers: { "apikey": serviceRoleKey, "Authorization": `Bearer ${serviceRoleKey}` }
    });
    if (!profileResponse.ok) {
      return jsonResponse({ ok: false, code: "ADMIN_CHECK_FAILED", message: "Non è stato possibile verificare i permessi amministrativi." }, 500);
    }
    const profile = firstObject(await profileResponse.json());
    if (profile?.role !== "admin") {
      return jsonResponse({ ok: false, code: "FORBIDDEN", message: "Questa funzione è riservata agli amministratori." }, 403);
    }

    const managementToken = Deno.env.get("NOSTRATOPUS_MANAGEMENT_API_TOKEN");
    if (!managementToken) {
      return jsonResponse({
        ok: false,
        code: "MANAGEMENT_TOKEN_MISSING",
        message: "Aggiungi il segreto NOSTRATOPUS_MANAGEMENT_API_TOKEN nelle Edge Function Secrets."
      });
    }

    const end = new Date();
    const start = new Date(end.getTime() - WINDOW_DAYS * 24 * 60 * 60 * 1000);
    const startAt = start.toISOString();
    const endAt = end.toISOString();

    // The billing-subscription endpoint is Alpha and explicitly responds
    // "This endpoint is not available yet" for this organization. Do not call it.
    // Instead, use the separate documented usage-meter endpoints and clearly
    // label the comparison as a rolling 30-day window, not the invoice cycle.
    let catalog = new Map<string, any>();
    try {
      const catalogPayload = await managementGet(
        `${MANAGEMENT_API}/v2/public/usage-meter-catalog`,
        managementToken,
        "Catalogo meter"
      );
      catalog = new Map((catalogPayload?.data || []).map((item: any) => [item.id, item.attributes || {}]));
    } catch (error) {
      console.warn("usage-monitor: catalogo meter non disponibile; uso unità di visualizzazione predefinite", error);
    }

    const metrics = await Promise.all(Object.entries(FREE_METERS).map(async ([meter, fallback]) => {
      const definition = catalog.get(meter) || {};
      const params = new URLSearchParams({ start_at: startAt, end_at: endAt });
      if (fallback.projectScoped) params.set("project_refs", PROJECT_REF);

      try {
        const payload = await managementGet(
          `${MANAGEMENT_API}/v2/organizations/${ORGANIZATION_SLUG}/usage/meters/${encodeURIComponent(meter)}?${params.toString()}`,
          managementToken,
          `Meter ${meter}`
        );
        const summary = payload?.data?.attributes?.summary || {};
        const rawUsage = Number(summary.quantity);
        if (!Number.isFinite(rawUsage)) throw new Error("Supabase non ha restituito un valore numerico per questo contatore.");

        const divisor = Number(definition.display_divisor || fallback.divisor);
        const used = rawUsage / (divisor > 0 ? divisor : fallback.divisor);
        const percent = fallback.quota > 0 ? (used / fallback.quota) * 100 : null;

        return {
          key: meter,
          meter,
          displayName: definition.display_name || fallback.displayName,
          used,
          quota: fallback.quota,
          percent,
          unit: definition.display_unit || fallback.unit,
          scope: fallback.projectScoped ? "project" : "organization",
          scopeLabel: fallback.projectScoped ? "progetto NostraTopus" : "intera organizzazione",
          aggregation: definition.display_aggregation || null,
          status: "available"
        };
      } catch (error) {
        const message = error instanceof Error ? error.message : "Errore di lettura";
        console.error(JSON.stringify({ event: "usage_meter_unavailable", meter, message }));
        return {
          key: meter,
          meter,
          displayName: definition.display_name || fallback.displayName,
          used: null,
          quota: fallback.quota,
          percent: null,
          unit: definition.display_unit || fallback.unit,
          scope: fallback.projectScoped ? "project" : "organization",
          scopeLabel: fallback.projectScoped ? "progetto NostraTopus" : "intera organizzazione",
          error: message
        };
      }
    }));

    const availableCount = metrics.filter((metric: any) => !metric.error).length;
    return jsonResponse({
      ok: true,
      planId: "free",
      planName: "Free",
      window: { start: startAt, end: endAt, days: WINDOW_DAYS, label: "Ultimi 30 giorni" },
      refreshedAt: new Date().toISOString(),
      metrics,
      note: "Confronto con le quote pubblicate del piano Free. Il periodo è mobile di 30 giorni e non è il ciclo ufficiale di fatturazione. Egress, Storage, Function invocations, MAU e Realtime sono aggregati a livello di organizzazione; Database size è limitato al progetto NostraTopus.",
      availableCount
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Errore sconosciuto";
    console.error(JSON.stringify({ event: "usage_monitor_failure", detail: message }));
    return jsonResponse({
      ok: false,
      code: "USAGE_API_ERROR",
      message: `Lettura dei contatori Supabase non riuscita: ${message}`
    });
  }
});
