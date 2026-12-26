import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const BUCKET = "collectible-cards";
const CACHE_TABLE = "collectible_asset_signed_url_cache";
const SIGNED_URL_TTL_SECONDS = 6 * 60 * 60;
const REFRESH_BEFORE_MS = 5 * 60 * 1000;
const MAX_CARD_IDS = 160;
const SIGNING_BATCH_SIZE = 80;

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-nostratopus-client",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Max-Age": "3600",
  "Cache-Control": "no-store, private"
};

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, "Content-Type": "application/json" }
  });
}

function getServiceKey(): string {
  const legacy = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (legacy) return legacy;
  const raw = Deno.env.get("SUPABASE_SECRET_KEYS");
  if (raw) {
    try {
      const keys = JSON.parse(raw);
      if (typeof keys?.default === "string") return keys.default;
    } catch { /* use the explicit configuration error below */ }
  }
  throw new Error("Configurazione della chiave server Supabase incompleta.");
}

function isUuid(value: unknown): value is string {
  return typeof value === "string" &&
    /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);
}

function safeStoragePath(value: unknown): value is string {
  if (typeof value !== "string" || !value || value.length > 512) return false;
  if (value.startsWith("/") || value.includes("?") || value.includes("#") ||
      value.includes(String.fromCharCode(92)) ||
      value.split("/").some(part => !part || part === "." || part === "..")) return false;
  return /^[A-Za-z0-9._/-]+$/.test(value) &&
    [".webp", ".avif", ".jpg", ".jpeg", ".png"].some(extension =>
      value.toLowerCase().endsWith(extension)
    );
}

type CardRow = {
  id: string;
  storage_path: string | null;
  game_type: string | null;
  rarity_key: string | null;
};

type SignedImage = {
  cardId: string;
  path: string;
  signedUrl: string;
  expiresAt: string;
};

Deno.serve(async (request: Request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (request.method !== "POST") {
    return json({ ok: false, error: "Metodo non supportato." }, 405);
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const userKey = Deno.env.get("SUPABASE_ANON_KEY") || Deno.env.get("SUPABASE_PUBLISHABLE_KEY");
  const authorization = request.headers.get("Authorization");
  if (!supabaseUrl || !userKey || !authorization) {
    return json({ ok: false, error: "Sessione non valida." }, 401);
  }

  try {
    const userClient = createClient(supabaseUrl, userKey, {
      global: { headers: { Authorization: authorization } },
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }
    });
    const { data: userData, error: userError } = await userClient.auth.getUser();
    const userId = String(userData?.user?.id || "");
    if (userError || !userId) return json({ ok: false, error: "Sessione non valida." }, 401);

    const body = await request.json().catch(() => null);
    if (!Array.isArray(body?.cardIds) || body.cardIds.length === 0 || body.cardIds.length > MAX_CARD_IDS) {
      return json({ ok: false, error: "Elenco delle carte non valido." }, 400);
    }
    const cardIds = [...new Set((body.cardIds as unknown[]).filter(isUuid))];
    if (!cardIds.length) return json({ ok: false, error: "Nessun identificativo carta valido." }, 400);

    const { data: maintenanceAllowed, error: maintenanceError } =
      await userClient.rpc("nostratopus_access_allowed");
    if (maintenanceError || maintenanceAllowed !== true) {
      return json({ ok: false, error: "NostraTopus è in manutenzione o l'accesso non è autorizzato." }, 503);
    }

    const serviceClient = createClient(supabaseUrl, getServiceKey(), {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }
    });

    const [{ data: profile, error: profileError }, { data: cards, error: cardsError }] = await Promise.all([
      serviceClient.from("profiles").select("role,username").eq("id", userId).maybeSingle(),
      serviceClient.from("collectible_cards")
        .select("id,storage_path,game_type,rarity_key")
        .in("id", cardIds)
        .in("game_type", ["troop", "spell", "event", "commander"])
    ]);
    if (profileError) throw profileError;
    if (cardsError) throw cardsError;
    if (!profile) return json({ ok: false, error: "Profilo utente non disponibile." }, 403);

    const isAdmin = profile.role === "admin";
    const isVullex = String(profile.username || "").trim().toLowerCase() === "vullex";

    const [{ data: ownedRows, error: ownedError }, { data: testingAllowed, error: testingError }] = await Promise.all([
      serviceClient.from("user_collectible_cards")
        .select("card_id")
        .eq("user_id", userId)
        .gt("quantity", 0)
        .in("card_id", cardIds),
      userClient.rpc("can_use_topoloni_goat_testing")
    ]);
    if (ownedError) throw ownedError;
    // A missing testing permission is treated as false; ownership and public
    // gallery permissions remain available without weakening the authorization.
    const canPreviewAll = isAdmin || isVullex || (!testingError && testingAllowed === true);
    const ownedIds = new Set((ownedRows || []).map((row: any) => String(row.card_id)));

    const authorizedCards = (cards || []).filter((card: CardRow) => {
      if (!card.id || !safeStoragePath(card.storage_path)) return false;
      if (card.rarity_key === "forbidden") return false;
      if (canPreviewAll) return true;
      if (ownedIds.has(String(card.id))) return true;
      return (card.game_type === "troop" && card.rarity_key === "profetica") ||
        card.game_type === "commander";
    });

    if (!authorizedCards.length) {
      return json({ ok: true, urls: [], deniedCount: cardIds.length });
    }

    const requested = authorizedCards.map((card: CardRow) => ({
      cardId: String(card.id),
      path: "goat-thumbs/" + card.storage_path
    }));

    const now = Date.now();
    const refreshBefore = new Date(now + REFRESH_BEFORE_MS).toISOString();
    const { data: cachedRows, error: cacheReadError } = await serviceClient
      .from(CACHE_TABLE)
      .select("asset_path,signed_url,expires_at")
      .in("asset_path", requested.map(item => item.path))
      .eq("cache_scope", "shared")
      .gt("expires_at", refreshBefore);
    if (cacheReadError) throw cacheReadError;

    const cacheByPath = new Map<string, any>(
      (cachedRows || []).map((row: any) => [String(row.asset_path), row])
    );
    const output: SignedImage[] = [];
    const missing = requested.filter(item => {
      const cached = cacheByPath.get(item.path);
      if (!cached?.signed_url || Date.parse(cached.expires_at || "") <= now + REFRESH_BEFORE_MS) return true;
      output.push({
        cardId: item.cardId,
        path: item.path,
        signedUrl: String(cached.signed_url),
        expiresAt: String(cached.expires_at)
      });
      return false;
    });

    const rowsToUpsert: any[] = [];
    for (let offset = 0; offset < missing.length; offset += SIGNING_BATCH_SIZE) {
      const batch = missing.slice(offset, offset + SIGNING_BATCH_SIZE);
      const { data: signedRows, error: signingError } = await serviceClient.storage
        .from(BUCKET)
        .createSignedUrls(batch.map(item => item.path), SIGNED_URL_TTL_SECONDS);
      if (signingError) throw signingError;

      const expiresAt = new Date(now + (SIGNED_URL_TTL_SECONDS - 60) * 1000).toISOString();
      (Array.isArray(signedRows) ? signedRows : []).forEach((signed: any, index: number) => {
        const path = String(signed?.path || batch[index]?.path || "");
        const requestedItem = batch.find(item => item.path === path);
        if (!requestedItem || typeof signed?.signedUrl !== "string" || !signed.signedUrl || signed?.error) return;

        output.push({
          cardId: requestedItem.cardId,
          path,
          signedUrl: signed.signedUrl,
          expiresAt
        });
        rowsToUpsert.push({
          asset_path: path,
          cache_scope: "shared",
          signed_url: signed.signedUrl,
          expires_at: expiresAt,
          updated_at: new Date(now).toISOString()
        });
      });
    }

    if (rowsToUpsert.length) {
      const { error: cacheWriteError } = await serviceClient
        .from(CACHE_TABLE)
        .upsert(rowsToUpsert, { onConflict: "asset_path,cache_scope" });
      if (cacheWriteError) console.warn("Cache condivisa miniature Goat non aggiornata:", cacheWriteError.message);
    }

    const order = new Map(requested.map((item, index) => [item.cardId, index]));
    output.sort((a, b) => (order.get(a.cardId) ?? 0) - (order.get(b.cardId) ?? 0));
    return json({ ok: true, urls: output, deniedCount: Math.max(0, cardIds.length - output.length) });
  } catch (error) {
    console.error("Topoloni Goat thumbnail URL issuance failed:",
      error instanceof Error ? error.message : "unknown");
    return json({ ok: false, error: "Non è stato possibile caricare le miniature di Topoloni Goat." }, 500);
  }
});
