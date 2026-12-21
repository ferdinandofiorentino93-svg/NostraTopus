import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Cache-Control": "no-store"
};

const PROJECT_REF = "fwnayovvcdqrxtlkpevf";
const MANAGEMENT_API = "https://api.supabase.com";
const MB = 1_000_000;
const GB = 1_000_000_000;

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" }
  });
}

function firstObject<T>(value: T | T[] | null | undefined): T | null {
  if (Array.isArray(value)) return value[0] ?? null;
  return value ?? null;
}

async function getApiActivity(token: string) {
  const endpoints = [
    {
      key: "apiCounts",
      label: "Conteggi API",
      url: `${MANAGEMENT_API}/v1/projects/${PROJECT_REF}/analytics/endpoints/usage.api-counts`
    },
    {
      key: "apiRequestsCount",
      label: "Richieste API",
      url: `${MANAGEMENT_API}/v1/projects/${PROJECT_REF}/analytics/endpoints/usage.api-requests-count`
    }
  ];
  const entries = await Promise.all(endpoints.map(async (endpoint) => {
    try {
      const response = await fetch(endpoint.url, {
        headers: { "Authorization": `Bearer ${token}`, "Accept": "application/json" }
      });
      const text = await response.text();
      let payload: any = null;
      try { payload = text ? JSON.parse(text) : null; } catch { payload = text.slice(0, 500); }
      if (!response.ok) {
        const detail = payload?.message || payload?.description || payload?.error || payload;
        throw new Error(`HTTP ${response.status}: ${typeof detail === "string" ? detail : JSON.stringify(detail)}`);
      }
      return [endpoint.key, { available: true, data: payload }];
    } catch (error) {
      return [endpoint.key, {
        available: false,
        error: error instanceof Error ? error.message : "Errore di lettura"
      }];
    }
  }));
  return Object.fromEntries(entries);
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

    // Exact current-project database and Storage measurements from Postgres.
    // The SQL function is SECURITY DEFINER and executable only by service_role.
    const snapshotResponse = await fetch(`${supabaseUrl}/rest/v1/rpc/nostratopus_admin_usage_snapshot`, {
      method: "POST",
      headers: {
        "apikey": serviceRoleKey,
        "Authorization": `Bearer ${serviceRoleKey}`,
        "Content-Type": "application/json"
      },
      body: "{}"
    });
    if (!snapshotResponse.ok) {
      const detail = (await snapshotResponse.text()).slice(0, 300);
      throw new Error(`Lettura del riepilogo database/Storage non riuscita (HTTP ${snapshotResponse.status}): ${detail}`);
    }
    const snapshot = await snapshotResponse.json();
    const databaseUsedMb = Number(snapshot.database_size_bytes || 0) / MB;
    const storageUsedMb = Number(snapshot.storage_size_bytes || 0) / MB;

    const metrics = [
      {
        key: "database_size",
        meter: "database_size",
        displayName: "Database size · NostraTopus",
        used: databaseUsedMb,
        quota: 500,
        percent: databaseUsedMb / 500 * 100,
        unit: "MB",
        scope: "project",
        scopeLabel: "progetto NostraTopus",
        status: "measured"
      },
      {
        key: "storage_size",
        meter: "storage_size",
        displayName: "Storage · NostraTopus (minimo organizzazione)",
        used: storageUsedMb,
        quota: 1000,
        percent: storageUsedMb / 1000 * 100,
        unit: "MB",
        scope: "project_lower_bound",
        scopeLabel: "oggetti del progetto NostraTopus; la quota è organizzativa",
        status: "measured_lower_bound"
      }
    ];

    // The v1 analytics endpoints are documented separately from the v2 usage
    // meter APIs. If they are not available, show their unavailability without
    // hiding the two exact Postgres measurements above.
    let activityStats: Record<string, unknown> | null = null;
    const managementToken = Deno.env.get("NOSTRATOPUS_MANAGEMENT_API_TOKEN");
    if (managementToken) {
      activityStats = await getApiActivity(managementToken);
    }

    const end = new Date();
    const start = new Date(end.getTime() - 30 * 24 * 60 * 60 * 1000);
    return jsonResponse({
      ok: true,
      planId: "free",
      planName: "Free",
      window: { start: start.toISOString(), end: end.toISOString(), days: 30, label: "Ultimi 30 giorni" },
      cycle: { start: start.toISOString(), end: end.toISOString() },
      refreshedAt: end.toISOString(),
      metrics,
      activityStats,
      storageObjectCount: Number(snapshot.storage_object_count || 0),
      storageByBucket: snapshot.storage_by_bucket || [],
      note: "Database size e Storage sono misurati direttamente nel progetto NostraTopus. La quota database Free è per progetto; la quota Storage è dell'organizzazione, quindi il valore Storage mostrato è un minimo (non include eventuali oggetti negli altri progetti). Egress, MAU, Edge Functions e Realtime non sono ricavati dai meter v2 perché Supabase restituisce 'This endpoint is not available yet'. Per i valori ufficiali di fatturazione usare la pagina Usage dell'organizzazione."
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Errore sconosciuto";
    console.error(JSON.stringify({ event: "usage_monitor_failure", detail: message }));
    return jsonResponse({
      ok: false,
      code: "USAGE_SNAPSHOT_ERROR",
      message: `Lettura dei consumi misurabili non riuscita: ${message}`
    });
  }
});
