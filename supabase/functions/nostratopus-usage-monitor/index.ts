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

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" }
  });
}

async function managementGet(url: string, token: string, endpointLabel: string) {
  const response = await fetch(url, {
    method: "GET",
    headers: {
      "Authorization": `Bearer ${token}`,
      "Accept": "application/json"
    }
  });
  const responseText = await response.text();
  let payload: any = null;
  try {
    payload = responseText ? JSON.parse(responseText) : null;
  } catch {
    payload = null;
  }
  if (!response.ok) {
    const apiMessage = payload?.message || payload?.error_description || payload?.error || payload || responseText.slice(0, 300);
    const printableMessage = typeof apiMessage === "string"
      ? apiMessage
      : JSON.stringify(apiMessage);
    console.error(JSON.stringify({
      event: "management_api_error",
      endpoint: endpointLabel,
      status: response.status,
      message: String(printableMessage || "No response details").slice(0, 500)
    }));
    throw new Error(`${endpointLabel} ha risposto HTTP ${response.status}: ${String(printableMessage || "dettaglio non disponibile").slice(0, 350)}`);
  }
  return payload;
}

function firstObject<T>(value: T | T[] | null | undefined): T | null {
  if (Array.isArray(value)) return value[0] ?? null;
  return value ?? null;
}

Deno.serve(async (request: Request) => {
  if (request.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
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
      headers: {
        "apikey": serviceRoleKey,
        "Authorization": `Bearer ${serviceRoleKey}`
      }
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

    const now = new Date();
    const subscriptionUrl = `${MANAGEMENT_API}/v2/organizations/${ORGANIZATION_SLUG}/billing/subscription`;
    console.log("usage-monitor: richiesta sottoscrizione organizzazione");
    const subscriptionPayload = await managementGet(subscriptionUrl, managementToken, "Sottoscrizione/billing");
    const subscription = subscriptionPayload?.data?.attributes;
    const cycleStart = subscription?.billing_cycle?.start;
    const cycleEnd = subscription?.billing_cycle?.end;
    if (!cycleStart || !cycleEnd || !Array.isArray(subscription?.rates)) {
      return jsonResponse({ ok: false, code: "SUBSCRIPTION_FORMAT_ERROR", message: "Supabase non ha restituito il ciclo di fatturazione previsto." }, 502);
    }

    console.log("usage-monitor: richiesta catalogo meter");
    const catalogPayload = await managementGet(`${MANAGEMENT_API}/v2/public/usage-meter-catalog`, managementToken, "Catalogo meter");
    const catalog = new Map((catalogPayload?.data || []).map((item: any) => [item.id, item.attributes || {}]));

    const includedRates = subscription.rates.filter((rate: any) => (
      rate?.included
      && rate.included.quantity !== null
      && rate.included.quantity !== undefined
      && rate?.meter
    ));

    const metrics = await Promise.all(includedRates.map(async (rate: any) => {
      const meterDefinition = catalog.get(rate.meter) || {};
      const params = new URLSearchParams({
        start_at: cycleStart,
        end_at: now.toISOString()
      });
      if (rate.variant) params.set("variants", rate.variant);
      if (rate.included?.scope === "project") params.set("project_refs", PROJECT_REF);

      try {
        const usagePayload = await managementGet(
          `${MANAGEMENT_API}/v2/organizations/${ORGANIZATION_SLUG}/usage/meters/${encodeURIComponent(rate.meter)}?${params.toString()}`,
          managementToken,
          `Meter ${rate.meter}`
        );
        const summary = usagePayload?.data?.attributes?.summary || {};
        const variants = Array.isArray(summary.variants) ? summary.variants : [];
        const selectedVariant = rate.variant
          ? variants.find((item: any) => item.variant === rate.variant)
          : null;
        const rawUsage = Number(
          selectedVariant?.quantity
          ?? summary.quantity
          ?? (variants.length ? variants.reduce((sum: number, item: any) => sum + Number(item.quantity || 0), 0) : 0)
        );
        const divisor = Number(meterDefinition.display_divisor || rate.unit?.base_units || 1);
        const unitBase = Number(rate.unit?.base_units || 1);
        const used = rawUsage / divisor;
        const quota = (Number(rate.included.quantity) * unitBase) / divisor;
        const percent = quota > 0 ? (used / quota) * 100 : null;

        return {
          key: `${rate.meter}-${rate.variant || "all"}-${rate.included.scope || "org"}`,
          meter: rate.meter,
          variant: rate.variant || null,
          displayName: rate.display_name || meterDefinition.display_name || rate.meter,
          variantLabel: rate.variant ? (meterDefinition.variants || []).find((item: any) => item.id === rate.variant)?.display_name || rate.variant : "",
          used,
          quota,
          percent,
          unit: meterDefinition.display_unit || rate.unit?.name || "",
          scope: rate.included.scope || "organization",
          status: "available"
        };
      } catch (error) {
        return {
          key: `${rate.meter}-${rate.variant || "all"}-${rate.included.scope || "org"}`,
          meter: rate.meter,
          variant: rate.variant || null,
          displayName: rate.display_name || meterDefinition.display_name || rate.meter,
          variantLabel: rate.variant || "",
          used: null,
          quota: null,
          percent: null,
          unit: rate.unit?.name || "",
          scope: rate.included.scope || "organization",
          error: error instanceof Error ? error.message : "Errore di lettura"
        };
      }
    }));

    return jsonResponse({
      ok: true,
      planId: subscription.plan?.id || null,
      planName: subscription.plan?.name || null,
      cycle: { start: cycleStart, end: cycleEnd },
      refreshedAt: now.toISOString(),
      metrics
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Errore sconosciuto";
    const isSubscriptionForbidden = message.includes("Sottoscrizione/billing ha risposto HTTP 403");
    const isMeterForbidden = message.includes("ha risposto HTTP 403") && message.includes("Meter ");
    const code = isSubscriptionForbidden ? "ORGANIZATION_SCOPE_REQUIRED"
      : isMeterForbidden ? "USAGE_PERMISSION_REQUIRED"
      : "USAGE_API_ERROR";
    const friendlyMessage = isSubscriptionForbidden
      ? "Supabase ha negato la lettura della sottoscrizione. Questo endpoint richiede entrambe le autorizzazioni: Organizations → Read only (organizations:read) e Organization Billing And Invoices → Read only (billing_read). Il token deve includere l'accesso all'organizzazione, non soltanto al progetto. Il tuo ruolo Owner è già sufficiente."
      : isMeterForbidden
        ? "Supabase ha negato la lettura dei contatori. Per il meter occorre billing_read oppure Organization Admin Read insieme a Usage Analytics Read. Verifica che il token includa l'accesso all'organizzazione."
        : `Lettura della Management API non riuscita: ${message}`;
    console.error(JSON.stringify({ event: "usage_monitor_failure", code, detail: message }));
    // Application-level error allows existing APK clients to show the
    // actionable diagnostic without turning it into a generic FunctionsHttpError.
    return jsonResponse({ ok: false, code, message: friendlyMessage });
  }
});
