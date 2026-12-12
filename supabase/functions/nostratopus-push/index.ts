import { createClient } from "npm:@supabase/supabase-js@2";
import { generateVapidKey, send, vapidPublicKey } from "jsr:@daaku/webpush@0.2.0";

// Deno 2.1.4 does not yet expose the Uint8Array Base64 helpers used by
// @daaku/webpush. Provide the small WHATWG-compatible subset it needs.
// Newer runtimes keep their native implementations.
type Base64CompatOptions = {
  alphabet?: "base64" | "base64url";
  omitPadding?: boolean;
};

const uint8ArrayConstructorCompat = Uint8Array as unknown as {
  fromBase64?: (
    input: string,
    options?: Pick<Base64CompatOptions, "alphabet">,
  ) => Uint8Array;
};

if (typeof uint8ArrayConstructorCompat.fromBase64 !== "function") {
  Object.defineProperty(Uint8Array, "fromBase64", {
    configurable: true,
    writable: true,
    value(input: string, _options?: Pick<Base64CompatOptions, "alphabet">) {
      // The Web Push helper accepts both standard and URL-safe Base64.
      const normalized = String(input)
        .replace(/\s+/g, "")
        .replace(/-/g, "+")
        .replace(/_/g, "/");
      const padded = normalized + "=".repeat((4 - normalized.length % 4) % 4);
      const decoded = atob(padded);
      const bytes = new Uint8Array(decoded.length);
      for (let i = 0; i < decoded.length; i++) {
        bytes[i] = decoded.charCodeAt(i);
      }
      return bytes;
    },
  });
}

const uint8ArrayPrototypeCompat = Uint8Array.prototype as unknown as {
  toBase64?: (this: Uint8Array, options?: Base64CompatOptions) => string;
};

if (typeof uint8ArrayPrototypeCompat.toBase64 !== "function") {
  Object.defineProperty(Uint8Array.prototype, "toBase64", {
    configurable: true,
    writable: true,
    value(this: Uint8Array, options: Base64CompatOptions = {}) {
      let binary = "";
      const chunkSize = 0x8000;
      for (let offset = 0; offset < this.length; offset += chunkSize) {
        const chunk = this.subarray(offset, Math.min(offset + chunkSize, this.length));
        binary += String.fromCharCode(...chunk);
      }
      let encoded = btoa(binary);
      if (options.alphabet === "base64url") {
        encoded = encoded.replace(/\+/g, "-").replace(/\//g, "_");
      }
      if (options.omitPadding) encoded = encoded.replace(/=+$/g, "");
      return encoded;
    },
  });
}

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Content-Type": "application/json",
};

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const secretKeys = JSON.parse(Deno.env.get("SUPABASE_SECRET_KEYS") ?? "{}");
const publishableKeys = JSON.parse(Deno.env.get("SUPABASE_PUBLISHABLE_KEYS") ?? "{}");
const SERVICE_KEY =
  secretKeys.default ??
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ??
  "";
const PUBLISHABLE_KEY =
  publishableKeys.default ??
  Deno.env.get("SUPABASE_ANON_KEY") ??
  "";
const APP_URL = "https://ferdinandofiorentino93-svg.github.io/NostraTopus/";

const admin = createClient(SUPABASE_URL, SERVICE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false },
});

function response(body: Record<string, unknown>, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: corsHeaders });
}

function constantTimeEqual(a: string, b: string) {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function allowedPushEndpoint(endpoint: string) {
  try {
    const url = new URL(endpoint);
    if (url.protocol !== "https:") return false;
    const host = url.hostname.toLowerCase();
    return [
      "fcm.googleapis.com",
      "updates.push.services.mozilla.com",
      "push.services.mozilla.com",
      "web.push.apple.com",
      "wns.windows.com",
    ].some((allowed) => host === allowed || host.endsWith("." + allowed));
  } catch {
    return false;
  }
}

async function authenticatedUser(req: Request) {
  const authorization = req.headers.get("authorization") ?? "";
  const token = authorization.replace(/^Bearer\s+/i, "");
  if (!token || !PUBLISHABLE_KEY) return { user: null, profile: null };

  const client = createClient(SUPABASE_URL, PUBLISHABLE_KEY, {
    global: { headers: { Authorization: `Bearer ${token}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: userData, error: userError } = await client.auth.getUser(token);
  if (userError || !userData.user) return { user: null, profile: null };

  const { data: profile } = await admin
    .from("profiles")
    .select("id, role")
    .eq("id", userData.user.id)
    .maybeSingle();

  return { user: userData.user, profile };
}

async function handlePushWebhook(req: Request) {
  const payload = await req.json().catch(() => ({}));
  const notificationId = String(payload.notification_id ?? "");
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(notificationId)) {
    return response({ error: "notification_id non valido." }, 400);
  }

  const { data: notification, error: notificationError } = await admin
    .from("user_notifications")
    .select("id,user_id,title,body,reference_type,reference_id,push_sent_at")
    .eq("id", notificationId)
    .maybeSingle();

  if (notificationError) return response({ error: "Lettura della notifica non riuscita." }, 500);
  if (!notification) return response({ error: "Notifica non trovata." }, 404);
  if (notification.push_sent_at) return response({ ok: true, skipped: "already_processed" });

  // Claim the notification so duplicate webhook deliveries cannot send it twice.
  const { data: claimed, error: claimError } = await admin
    .from("user_notifications")
    .update({ push_sent_at: new Date().toISOString() })
    .eq("id", notificationId)
    .is("push_sent_at", null)
    .select("id")
    .maybeSingle();

  if (claimError) return response({ error: "Impossibile acquisire la notifica." }, 500);
  if (!claimed) return response({ ok: true, skipped: "already_processed" });

  const [{ data: subscriptions, error: subscriptionsError }, { data: privateJwk, error: keyError }] =
    await Promise.all([
      admin
        .from("push_subscriptions")
        .select("id,subscription,endpoint")
        .eq("user_id", notification.user_id)
        .eq("enabled", true),
      admin.rpc("nt_get_push_vapid_private"),
    ]);

  if (subscriptionsError || keyError || !privateJwk) {
    return response({ error: "Configurazione push non disponibile." }, 500);
  }

  const isTokyoRoomNotification =
    notification.reference_type === "challenge" &&
    String(notification.title || "").toUpperCase().startsWith("TOKYO:") &&
    Boolean(notification.reference_id);
  const targetTab = notification.reference_type === "bet"
    ? "bets"
    : notification.reference_type === "wheel"
      ? "wheel"
      : notification.reference_type === "bingo"
        ? "bingo"
        : isTokyoRoomNotification
          ? "challenges"
          : "home";
  const targetUrl = isTokyoRoomNotification
    ? `${APP_URL}?tab=challenges&mode=tokyo&room=${encodeURIComponent(notification.reference_id)}`
    : `${APP_URL}?tab=${targetTab}`;
  const pushPayload = JSON.stringify({
    title: notification.title,
    body: notification.body,
    url: targetUrl,
    image: notification.reference_type === "ability_attack"
      ? `${APP_URL}ability-rat-mascot.svg`
      : undefined,
    tag: `nostratopus-${notification.id}`,
  });

  let sent = 0;
  let removed = 0;
  for (const row of subscriptions ?? []) {
    if (!allowedPushEndpoint(row.endpoint)) {
      await admin.from("push_subscriptions").delete().eq("id", row.id);
      removed++;
      continue;
    }

    try {
      await send(row.subscription, pushPayload, {
        vapid: privateJwk,
        subscriber: APP_URL,
        ttl: 3600,
      });
      sent++;
    } catch (error) {
      const status = Number((error as { statusCode?: number })?.statusCode ?? 0);
      const permanent = Boolean((error as { permanent?: boolean })?.permanent);
      if (permanent || status === 404 || status === 410) {
        await admin.from("push_subscriptions").delete().eq("id", row.id);
        removed++;
      }
    }
  }

  return response({ ok: true, sent, removed });
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: corsHeaders });
  }
  if (req.method !== "POST") return response({ error: "Metodo non supportato." }, 405);
  if (!SUPABASE_URL || !SERVICE_KEY) return response({ error: "Servizio push non configurato." }, 500);

  try {
    // Database webhook calls carry the Supabase secret key in the apikey header.
    const apiKey = req.headers.get("apikey") ?? "";
    if (constantTimeEqual(apiKey, SERVICE_KEY)) {
      return await handlePushWebhook(req);
    }

    const { user, profile } = await authenticatedUser(req);
    if (!user || !profile) return response({ error: "Accesso non autorizzato." }, 401);

    const body = await req.json().catch(() => ({}));
    const action = String(body.action ?? "");

    if (action === "setup") {
      if (profile.role !== "admin") {
        return response({ error: "Solo l’amministratore può configurare le notifiche push." }, 403);
      }

      // Keep setup failures readable to the client and log only safe diagnostics.
      const { data: currentConfig, error: configError } = await admin
        .from("notification_settings")
        .select("vapid_public_key")
        .eq("id", 1)
        .maybeSingle();

      if (configError) {
        console.error("push.setup.config_read_failed", {
          code: configError.code ?? null,
          message: configError.message ?? null,
        });
        return response({
          error: "Impossibile leggere la configurazione push.",
          stage: "config_read",
        });
      }

      if (currentConfig?.vapid_public_key) {
        return response({ configured: true, publicKey: currentConfig.vapid_public_key });
      }

      let privateJwk: JsonWebKey;
      let publicKey: string;
      try {
        privateJwk = await generateVapidKey();
        publicKey = await vapidPublicKey(privateJwk);
      } catch (error) {
        console.error("push.setup.vapid_generation_failed", {
          name: error instanceof Error ? error.name : "UnknownError",
          message: error instanceof Error ? error.message : String(error),
        });
        return response({
          error: "Non è stato possibile generare le chiavi VAPID.",
          stage: "vapid_generation",
        });
      }

      const { error: saveError } = await admin.rpc("nt_store_push_config", {
        p_private_jwk: privateJwk,
        p_public_key: publicKey,
        p_service_key: SERVICE_KEY,
        p_project_url: SUPABASE_URL,
      });

      if (saveError) {
        console.error("push.setup.vault_save_failed", {
          code: saveError.code ?? null,
          message: saveError.message ?? null,
          details: saveError.details ?? null,
          hint: saveError.hint ?? null,
        });
        return response({
          error: "Le chiavi VAPID sono state generate, ma il salvataggio sicuro non è riuscito.",
          stage: "vault_save",
          code: saveError.code ?? null,
        });
      }

      return response({ configured: true, publicKey });
    }

    if (action === "status") {
      const endpoint = String(body.endpoint ?? "");
      if (!endpoint || !allowedPushEndpoint(endpoint)) {
        return response({ error: "Endpoint non valido." }, 400);
      }
      const { data: existing, error } = await admin
        .from("push_subscriptions")
        .select("id")
        .eq("user_id", user.id)
        .eq("endpoint", endpoint)
        .eq("enabled", true)
        .maybeSingle();
      if (error) return response({ error: "Impossibile leggere lo stato delle notifiche." }, 500);
      return response({ subscribed: Boolean(existing) });
    }

    if (action === "subscribe") {
      const subscription = body.subscription;
      if (
        !subscription ||
        typeof subscription.endpoint !== "string" ||
        !allowedPushEndpoint(subscription.endpoint) ||
        typeof subscription.keys?.p256dh !== "string" ||
        typeof subscription.keys?.auth !== "string"
      ) {
        return response({ error: "Sottoscrizione push non valida." }, 400);
      }

      const { error } = await admin.from("push_subscriptions").upsert({
        user_id: user.id,
        endpoint: subscription.endpoint,
        subscription,
        user_agent: (req.headers.get("user-agent") ?? "").slice(0, 300),
        enabled: true,
        updated_at: new Date().toISOString(),
      }, { onConflict: "endpoint" });

      if (error) return response({ error: "Registrazione del dispositivo non riuscita." }, 500);
      return response({ subscribed: true });
    }

    if (action === "unsubscribe") {
      const endpoint = String(body.endpoint ?? "");
      if (!endpoint) return response({ error: "Endpoint mancante." }, 400);
      const { error } = await admin
        .from("push_subscriptions")
        .delete()
        .eq("user_id", user.id)
        .eq("endpoint", endpoint);
      if (error) return response({ error: "Rimozione del dispositivo non riuscita." }, 500);
      return response({ subscribed: false });
    }

    return response({ error: "Azione non riconosciuta." }, 400);
  } catch (error) {
    console.error("push.request.unexpected_error", {
      name: error instanceof Error ? error.name : "UnknownError",
      message: error instanceof Error ? error.message : String(error),
    });
    return response({ error: error instanceof Error ? error.message : "Errore interno." }, 500);
  }
});
