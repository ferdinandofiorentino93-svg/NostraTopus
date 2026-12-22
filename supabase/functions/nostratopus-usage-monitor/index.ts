import "jsr:@supabase/functions-js/edge-runtime.d.ts";

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-nt-usage-scheduler",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Cache-Control": "no-store"
};

const PROJECT_REF = "fwnayovvcdqrxtlkpevf";
const ORGANIZATION_SLUG = "iqkkwfwjjokigtrfymxx";
const MANAGEMENT_API = "https://api.supabase.com";
const MB = 1_000_000;
const GB = 1_000_000_000;
const PROJECT_MONTHLY_TARGET_GB = 5;

type JsonRecord = Record<string, any>;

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

function safeNumber(value: unknown, fallback = 0): number {
  const number = Number(value);
  return Number.isFinite(number) ? number : fallback;
}

function toGigabytes(value: unknown, divisor = GB): number {
  return safeNumber(value, 0) / (divisor > 0 ? divisor : GB);
}

function getVariantQuantity(usage: JsonRecord, variantName: "cached" | "uncached"): number {
  const variants = usage?.data?.attributes?.summary?.variants;
  if (!Array.isArray(variants)) {
    throw new Error("Supabase non ha restituito la suddivisione cached/uncached del meter Egress.");
  }
  const match = variants.find((variant: JsonRecord) => variant?.variant === variantName);
  return safeNumber(match?.quantity, 0);
}

function getIncludedQuotaGb(subscription: JsonRecord, variantName: "cached" | "uncached"): number {
  const rates = subscription?.data?.attributes?.rates;
  if (!Array.isArray(rates)) return 5;
  const rate = rates.find((item: JsonRecord) => item?.meter === "egress" && item?.variant === variantName);
  const included = rate?.included;
  if (!included || included.quantity === undefined || included.quantity === null) return 5;

  const quantity = safeNumber(included.quantity, 5);
  const unitName = String(rate?.unit?.name || "").toLowerCase();
  if (unitName === "gb" || unitName === "gigabyte" || unitName === "gigabytes") return quantity;

  const baseUnits = safeNumber(rate?.unit?.base_units, 1);
  return quantity * baseUnits / GB;
}

async function fetchManagementJson(url: string, token: string): Promise<JsonRecord> {
  const response = await fetch(url, {
    headers: {
      "Authorization": `Bearer ${token}`,
      "Accept": "application/json"
    },
    signal: AbortSignal.timeout(15_000)
  });
  const text = await response.text();
  let payload: JsonRecord = {};
  try {
    payload = text ? JSON.parse(text) : {};
  } catch {
    payload = { detail: text.slice(0, 400) };
  }
  if (!response.ok) {
    const detail = payload?.message || payload?.description || payload?.error || payload?.detail || "Risposta non valida";
    throw new Error(`GET ${new URL(url).pathname} · Management API HTTP ${response.status}: ${typeof detail === "string" ? detail : JSON.stringify(detail)}`);
  }
  return payload;
}

async function fetchUsageMeter(token: string, startAt: string, endAt: string, projectRef?: string): Promise<JsonRecord> {
  const url = new URL(`${MANAGEMENT_API}/v2/organizations/${ORGANIZATION_SLUG}/usage/meters/egress`);
  url.searchParams.set("start_at", startAt);
  url.searchParams.set("end_at", endAt);
  if (projectRef) url.searchParams.set("project_refs", projectRef);
  return await fetchManagementJson(url.toString(), token);
}

async function recordSnapshot(
  supabaseUrl: string,
  serviceRoleKey: string,
  row: JsonRecord
): Promise<void> {
  const response = await fetch(`${supabaseUrl}/rest/v1/nostratopus_egress_monitor_snapshots`, {
    method: "POST",
    headers: {
      "apikey": serviceRoleKey,
      "Authorization": `Bearer ${serviceRoleKey}`,
      "Content-Type": "application/json",
      "Prefer": "return=minimal"
    },
    body: JSON.stringify(row),
    signal: AbortSignal.timeout(15_000)
  });
  if (!response.ok) {
    const detail = (await response.text()).slice(0, 500);
    throw new Error(`Salvataggio snapshot Egress non riuscito (HTTP ${response.status}): ${detail}`);
  }
}

async function getApiActivity(token: string) {
  const endpoints = [
    {
      key: "apiCounts",
      url: `${MANAGEMENT_API}/v1/projects/${PROJECT_REF}/analytics/endpoints/usage.api-counts`
    },
    {
      key: "apiRequestsCount",
      url: `${MANAGEMENT_API}/v1/projects/${PROJECT_REF}/analytics/endpoints/usage.api-requests-count`
    }
  ];
  const entries = await Promise.all(endpoints.map(async (endpoint) => {
    try {
      const payload = await fetchManagementJson(endpoint.url, token);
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

async function getDatabaseAndStorageSnapshot(supabaseUrl: string, serviceRoleKey: string) {
  const response = await fetch(`${supabaseUrl}/rest/v1/rpc/nostratopus_admin_usage_snapshot`, {
    method: "POST",
    headers: {
      "apikey": serviceRoleKey,
      "Authorization": `Bearer ${serviceRoleKey}`,
      "Content-Type": "application/json"
    },
    body: "{}",
    signal: AbortSignal.timeout(15_000)
  });
  if (!response.ok) {
    const detail = (await response.text()).slice(0, 300);
    throw new Error(`Lettura del riepilogo database/Storage non riuscita (HTTP ${response.status}): ${detail}`);
  }
  return await response.json();
}

async function buildEgressSnapshot(token: string, sampledAt: string) {
  let subscription: JsonRecord | null = null;
  let cycleStart = "";
  let cycleEnd = "";
  let cycleSource: "billing_cycle" | "calendar_month_fallback" = "billing_cycle";

  const subscriptionUrl = MANAGEMENT_API + "/v2/organizations/" + ORGANIZATION_SLUG + "/billing/subscription";
  try {
    subscription = await fetchManagementJson(subscriptionUrl, token);
    const cycle = subscription?.data?.attributes?.billing_cycle;
    cycleStart = String(cycle?.start || "");
    cycleEnd = String(cycle?.end || "");
    if (!cycleStart || !cycleEnd) throw new Error("La Management API non ha restituito il ciclo di fatturazione.");
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (!message.includes("This endpoint is not available yet")) throw error;
    // This subscription endpoint is not enabled for every organization yet.
    // Keep official meter readings, but label this period as UTC calendar month.
    const now = new Date(sampledAt);
    cycleStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString();
    cycleEnd = sampledAt;
    cycleSource = "calendar_month_fallback";
    subscription = null;
  }

  const [organizationUsage, projectUsage, meterCatalog] = await Promise.all([
    fetchUsageMeter(token, cycleStart, sampledAt),
    fetchUsageMeter(token, cycleStart, sampledAt, PROJECT_REF),
    fetchManagementJson(MANAGEMENT_API + "/v2/public/usage-meter-catalog", token)
  ]);

  const catalogMeter = Array.isArray(meterCatalog?.data)
    ? meterCatalog.data.find((item: JsonRecord) => item?.id === "egress")
    : null;
  const displayDivisor = safeNumber(catalogMeter?.attributes?.display_divisor, GB);
  const displayUnit = String(catalogMeter?.attributes?.display_unit || "GB");
  const organizationUncachedGb = toGigabytes(getVariantQuantity(organizationUsage, "uncached"), displayDivisor);
  const organizationCachedGb = toGigabytes(getVariantQuantity(organizationUsage, "cached"), displayDivisor);
  const projectUncachedGb = toGigabytes(getVariantQuantity(projectUsage, "uncached"), displayDivisor);
  const projectCachedGb = toGigabytes(getVariantQuantity(projectUsage, "cached"), displayDivisor);
  const quotaUncachedGb = subscription ? getIncludedQuotaGb(subscription, "uncached") : 5;
  const quotaCachedGb = subscription ? getIncludedQuotaGb(subscription, "cached") : 5;

  return {
    sampledAt,
    cycleStart,
    cycleEnd,
    cycleSource,
    planName: String(subscription?.data?.attributes?.plan?.name || subscription?.data?.attributes?.plan?.id || "Free · fallback calendario"),
    displayUnit,
    organizationUncachedGb,
    organizationCachedGb,
    organizationTotalGb: organizationUncachedGb + organizationCachedGb,
    projectUncachedGb,
    projectCachedGb,
    projectTotalGb: projectUncachedGb + projectCachedGb,
    quotaUncachedGb,
    quotaCachedGb,
    projectTargetTotalGb: PROJECT_MONTHLY_TARGET_GB
  };
}
function toDatabaseStorageMetrics(databaseUsedMb: number, storageUsedMb: number) {
  return [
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
      scopeLabel: "oggetti del progetto; quota condivisa a livello organizzazione",
      status: "measured_lower_bound"
    }
  ];
}

function snapshotErrorRow(sampledAt: string, status: string, errorMessage: string) {
  return {
    sampled_at: sampledAt,
    project_ref: PROJECT_REF,
    status,
    error_message: errorMessage.slice(0, 1000),
    project_target_total_gb: PROJECT_MONTHLY_TARGET_GB
  };
}

function toUsageMetrics(snapshot: JsonRecord, databaseUsedMb: number, storageUsedMb: number) {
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
      scopeLabel: "oggetti del progetto; quota condivisa a livello organizzazione",
      status: "measured_lower_bound"
    },
    {
      key: "egress_uncached",
      meter: "egress",
      displayName: "Egress",
      variantLabel: "Uncached · organizzazione",
      used: snapshot.organizationUncachedGb,
      quota: snapshot.quotaUncachedGb,
      percent: snapshot.quotaUncachedGb > 0 ? snapshot.organizationUncachedGb / snapshot.quotaUncachedGb * 100 : null,
      unit: "GB",
      scope: "organization",
      scopeLabel: "ciclo di fatturazione · tutti i progetti",
      status: "measured"
    },
    {
      key: "egress_cached",
      meter: "egress",
      displayName: "Egress",
      variantLabel: "Cached · organizzazione",
      used: snapshot.organizationCachedGb,
      quota: snapshot.quotaCachedGb,
      percent: snapshot.quotaCachedGb > 0 ? snapshot.organizationCachedGb / snapshot.quotaCachedGb * 100 : null,
      unit: "GB",
      scope: "organization",
      scopeLabel: "ciclo di fatturazione · tutti i progetti",
      status: "measured"
    },
    {
      key: "egress_project_total",
      meter: "egress",
      displayName: "Egress totale · NostraTopus",
      variantLabel: "Obiettivo operativo combinato",
      used: snapshot.projectTotalGb,
      quota: snapshot.projectTargetTotalGb,
      percent: snapshot.projectTargetTotalGb > 0 ? snapshot.projectTotalGb / snapshot.projectTargetTotalGb * 100 : null,
      unit: "GB",
      scope: "project",
      scopeLabel: "uncached + cached · solo progetto NostraTopus",
      status: "measured"
    }
  ];
  return metrics;
}

Deno.serve(async (request: Request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") {
    return jsonResponse({ ok: false, code: "METHOD_NOT_ALLOWED", message: "Metodo non supportato." }, 405);
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const supabaseAnonKey = Deno.env.get("SUPABASE_ANON_KEY") || Deno.env.get("SUPABASE_PUBLISHABLE_KEY");
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const authorization = request.headers.get("Authorization") || "";
  const isInternalCron = Boolean(
    serviceRoleKey
    && authorization === `Bearer ${serviceRoleKey}`
    && request.headers.get("x-nt-usage-scheduler") === "1"
  );

  if (!supabaseUrl || !supabaseAnonKey || !serviceRoleKey || !authorization) {
    return jsonResponse({ ok: false, code: "AUTH_CONFIGURATION_ERROR", message: "Configurazione di autenticazione non disponibile." }, 500);
  }

  try {
    if (!isInternalCron) {
      const userResponse = await fetch(`${supabaseUrl}/auth/v1/user`, {
        headers: { "apikey": supabaseAnonKey, "Authorization": authorization },
        signal: AbortSignal.timeout(10_000)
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
        headers: { "apikey": serviceRoleKey, "Authorization": `Bearer ${serviceRoleKey}` },
        signal: AbortSignal.timeout(10_000)
      });
      if (!profileResponse.ok) {
        return jsonResponse({ ok: false, code: "ADMIN_CHECK_FAILED", message: "Non è stato possibile verificare i permessi amministrativi." }, 500);
      }
      const profile = firstObject(await profileResponse.json());
      if (profile?.role !== "admin") {
        return jsonResponse({ ok: false, code: "FORBIDDEN", message: "Questa funzione è riservata agli amministratori." }, 403);
      }
    }

    const sampledAt = new Date().toISOString();
    const managementToken = Deno.env.get("NOSTRATOPUS_MANAGEMENT_API_TOKEN");

    if (!managementToken) {
      const message = "Manca il token Management API. Aggiungi NOSTRATOPUS_MANAGEMENT_API_TOKEN nei Secrets della Edge Function con permessi organizations:read e billing_read.";
      if (isInternalCron) {
        await recordSnapshot(supabaseUrl, serviceRoleKey, snapshotErrorRow(sampledAt, "management_token_missing", message));
      }
      return jsonResponse({ ok: false, code: "MANAGEMENT_TOKEN_MISSING", message }, 200);
    }

    let egressSnapshot: JsonRecord;
    try {
      egressSnapshot = await buildEgressSnapshot(managementToken, sampledAt);
    } catch (error) {
      const message = error instanceof Error ? error.message : "Errore di lettura Egress.";
      await recordSnapshot(supabaseUrl, serviceRoleKey, snapshotErrorRow(sampledAt, "api_error", message));

      if (isInternalCron) {
        return jsonResponse({
          ok: false,
          code: "EGRESS_API_ERROR",
          message: `Lettura Egress non riuscita: ${message}`
        }, 200);
      }

      // Preserve the existing database and Storage dashboard when the official
      // egress meter is unavailable for this organization.
      const dbSnapshot = await getDatabaseAndStorageSnapshot(supabaseUrl, serviceRoleKey);
      const databaseUsedMb = Number(dbSnapshot.database_size_bytes || 0) / MB;
      const storageUsedMb = Number(dbSnapshot.storage_size_bytes || 0) / MB;
      return jsonResponse({
        ok: true,
        code: "EGRESS_API_ERROR",
        egressUnavailable: true,
        egressError: message,
        planId: "free",
        planName: "Free",
        refreshedAt: sampledAt,
        window: { start: null, end: sampledAt, label: "Egress non disponibile" },
        metrics: toDatabaseStorageMetrics(databaseUsedMb, storageUsedMb),
        storageObjectCount: Number(dbSnapshot.storage_object_count || 0),
        storageByBucket: dbSnapshot.storage_by_bucket || [],
        note: "Database e Storage sono misurati direttamente nel progetto. Il contatore ufficiale Egress cached/uncached non è disponibile tramite la Management API per questa organizzazione; consulta il report orario per il proxy parziale dei byte nei log gateway."
      });
    }

    const snapshotRow = {
      sampled_at: sampledAt,
      billing_cycle_start: egressSnapshot.cycleStart,
      billing_cycle_end: egressSnapshot.cycleEnd,
      plan_name: egressSnapshot.planName,
      project_ref: PROJECT_REF,
      status: "ok",
      organization_uncached_gb: egressSnapshot.organizationUncachedGb,
      organization_cached_gb: egressSnapshot.organizationCachedGb,
      organization_total_gb: egressSnapshot.organizationTotalGb,
      project_uncached_gb: egressSnapshot.projectUncachedGb,
      project_cached_gb: egressSnapshot.projectCachedGb,
      project_total_gb: egressSnapshot.projectTotalGb,
      quota_uncached_gb: egressSnapshot.quotaUncachedGb,
      quota_cached_gb: egressSnapshot.quotaCachedGb,
      project_target_total_gb: PROJECT_MONTHLY_TARGET_GB
    };

    // Save every scheduled sample. Admin refreshes also create a snapshot for continuity.
    await recordSnapshot(supabaseUrl, serviceRoleKey, snapshotRow);

    const dbSnapshot = await getDatabaseAndStorageSnapshot(supabaseUrl, serviceRoleKey);
    const databaseUsedMb = Number(dbSnapshot.database_size_bytes || 0) / MB;
    const storageUsedMb = Number(dbSnapshot.storage_size_bytes || 0) / MB;

    let activityStats: Record<string, unknown> | null = null;
    if (!isInternalCron) {
      activityStats = await getApiActivity(managementToken);
    }

    const metrics = toUsageMetrics(
      egressSnapshot,
      databaseUsedMb,
      storageUsedMb
    );

    return jsonResponse({
      ok: true,
      planId: String(egressSnapshot.planName || "").toLowerCase(),
      planName: egressSnapshot.planName,
      refreshedAt: sampledAt,
      cycle: {
        start: egressSnapshot.cycleStart,
        end: egressSnapshot.cycleEnd,
        source: egressSnapshot.cycleSource
      },
      window: {
        start: egressSnapshot.cycleStart,
        end: sampledAt,
        label: egressSnapshot.cycleSource === "billing_cycle" ? "Ciclo di fatturazione corrente" : "Mese di calendario UTC (ripiego: API ciclo non disponibile)"
      },
      metrics,
      egress: {
        organization: {
          uncachedGb: egressSnapshot.organizationUncachedGb,
          cachedGb: egressSnapshot.organizationCachedGb,
          totalGb: egressSnapshot.organizationTotalGb,
          uncachedQuotaGb: egressSnapshot.quotaUncachedGb,
          cachedQuotaGb: egressSnapshot.quotaCachedGb
        },
        project: {
          ref: PROJECT_REF,
          uncachedGb: egressSnapshot.projectUncachedGb,
          cachedGb: egressSnapshot.projectCachedGb,
          totalGb: egressSnapshot.projectTotalGb,
          targetTotalGb: PROJECT_MONTHLY_TARGET_GB
        }
      },
      activityStats,
      storageObjectCount: Number(dbSnapshot.storage_object_count || 0),
      storageByBucket: dbSnapshot.storage_by_bucket || [],
      note: egressSnapshot.cycleSource === "billing_cycle" ? "Egress, Cached Egress e Uncached Egress sono letti dal meter ufficiale Management API v2 per il ciclo di fatturazione corrente. Le due quote Free sono indipendenti (5 GB uncached + 5 GB cached); l'obiettivo operativo NostraTopus è massimo 5 GB complessivi sul solo progetto. Le quote Supabase sono a livello organizzazione." : "Egress è misurato dal meter ufficiale Supabase, ma l'endpoint del ciclo di fatturazione non è disponibile per questa organizzazione. Il periodo mostrato è quindi il mese di calendario UTC corrente, non il ciclo di fatturazione ufficiale. Quote Free assunte: 5 GB uncached + 5 GB cached a livello organizzazione; obiettivo NostraTopus: 5 GB complessivi sul progetto."
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Errore sconosciuto";
    console.error(JSON.stringify({ event: "usage_monitor_failure", detail: message }));
    return jsonResponse({
      ok: false,
      code: "USAGE_SNAPSHOT_ERROR",
      message: `Lettura dei consumi non riuscita: ${message}`
    }, 500);
  }
});
