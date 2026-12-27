import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";
import { getRlsAuthorizedQ4Paths } from "./authorization.ts";

const BUCKET = "collectible-cards";
const TOKEN_TTL_SECONDS = 10 * 60;
const AUTHORIZATION_PROOF_TTL_SECONDS = 60;
const MAX_PATHS = 50;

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

function getKey(name: "user" | "service"): string {
  if (name === "service") {
    const legacy = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
    if (legacy) return legacy;
    const raw = Deno.env.get("SUPABASE_SECRET_KEYS");
    if (raw) {
      try { const keys = JSON.parse(raw); if (typeof keys?.default === "string") return keys.default; } catch { /* ignore */ }
    }
  } else {
    const direct = Deno.env.get("SUPABASE_ANON_KEY") || Deno.env.get("SUPABASE_PUBLISHABLE_KEY");
    if (direct) return direct;
    const raw = Deno.env.get("SUPABASE_PUBLISHABLE_KEYS");
    if (raw) {
      try { const keys = JSON.parse(raw); if (typeof keys?.default === "string") return keys.default; } catch { /* ignore */ }
    }
  }
  throw new Error("Configurazione delle chiavi Supabase incompleta.");
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}
function bytesToBase64Url(bytes: Uint8Array): string {
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(offset, Math.min(offset + 0x8000, bytes.length)));
  }
  return btoa(binary).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}
async function sha256Hex(value: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)));
  return bytesToHex(digest);
}

function isSafeQ4Path(value: unknown): value is string {
  if (typeof value !== "string" || value.length === 0 || value.length > 512) return false;
  if (!value.startsWith("game-q4/") || value.startsWith("/") ||
      value.includes("?") || value.includes("#") ||
      value.includes(String.fromCharCode(92)) ||
      value.split("/").some((part) => !part || part === "." || part === "..")) return false;
  if (!/^[A-Za-z0-9._/-]+$/.test(value)) return false;
  return [".webp", ".avif", ".jpg", ".jpeg", ".png"].some((extension) => value.toLowerCase().endsWith(extension));
}
function originalPath(q4Path: string): string {
  return q4Path.slice("game-q4/".length);
}

async function getBeautyTournamentAuthorizedPaths(serviceClient: any, paths: string[]): Promise<Set<string>> {
  if (!paths.length) return new Set();
  const { data: state, error: stateError } = await serviceClient
    .from("card_beauty_multiplayer_state")
    .select("tournament_id,round_number,batch_number,status,deadline_at")
    .eq("singleton", true)
    .maybeSingle();
  if (stateError) throw stateError;
  if (!state || state.status !== "active" || new Date(state.deadline_at).getTime() <= Date.now()) {
    return new Set();
  }

  const { data: duels, error: duelsError } = await serviceClient
    .from("card_beauty_multiplayer_duels")
    .select("card_a_id,card_b_id")
    .eq("tournament_id", state.tournament_id)
    .eq("round_number", state.round_number)
    .eq("batch_number", state.batch_number)
    .eq("status", "active");
  if (duelsError) throw duelsError;

  const activeCardIds = new Set<string>();
  for (const duel of duels || []) {
    if (duel.card_a_id) activeCardIds.add(String(duel.card_a_id));
    if (duel.card_b_id) activeCardIds.add(String(duel.card_b_id));
  }
  if (!activeCardIds.size) return new Set();

  const originals = [...new Set(paths.map(originalPath))];
  const { data: cards, error: cardsError } = await serviceClient
    .from("collectible_cards")
    .select("id,storage_path,rarity_key")
    .in("storage_path", originals);
  if (cardsError) throw cardsError;

  const allowedOriginals = new Set(
    (cards || [])
      .filter((card: any) =>
        card?.id &&
        card?.storage_path &&
        activeCardIds.has(String(card.id)) &&
        String(card.rarity_key || "").trim().toLowerCase() !== "forbidden"
      )
      .map((card: any) => String(card.storage_path))
  );
  return new Set(paths.filter((path) => allowedOriginals.has(originalPath(path))));
}

async function getMarketAuthorizedPaths(serviceClient: any, paths: string[]): Promise<Set<string>> {
  const originals = [...new Set(paths.map(originalPath))];
  if (!originals.length) return new Set();
  const { data: cards, error: cardError } = await serviceClient
    .from("collectible_cards")
    .select("id,storage_path")
    .in("storage_path", originals);
  if (cardError) throw cardError;
  if (!cards?.length) return new Set();

  const cardIdByPath = new Map<string, string>(
    cards.filter((card: any) => card.id && card.storage_path)
      .map((card: any) => [String(card.storage_path), String(card.id)])
  );
  const cardIds = [...new Set(cardIdByPath.values())];
  if (!cardIds.length) return new Set();

  const nowIso = new Date().toISOString();
  const [auctionResult, tradeResult] = await Promise.all([
    serviceClient.from("collectible_auctions")
      .select("card_id").in("card_id", cardIds)
      .eq("status", "active").gt("ends_at", nowIso),
    serviceClient.from("collectible_trade_listings")
      .select("card_id").in("card_id", cardIds)
      .eq("status", "active")
  ]);
  if (auctionResult.error) throw auctionResult.error;
  if (tradeResult.error) throw tradeResult.error;
  const listedIds = new Set([
    ...(auctionResult.data || []).map((row: any) => String(row.card_id)),
    ...(tradeResult.data || []).map((row: any) => String(row.card_id))
  ]);
  const listedOriginals = new Set<string>();
  for (const [path, cardId] of cardIdByPath.entries()) {
    if (listedIds.has(cardId)) listedOriginals.add(path);
  }
  return new Set(paths.filter((path) => listedOriginals.has(originalPath(path))));
}

Deno.serve(async (request: Request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (request.method !== "POST") return json({ ok: false, error: "Metodo non supportato." }, 405);

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  const authorization = request.headers.get("Authorization");
  if (!supabaseUrl || !authorization) return json({ ok: false, error: "Sessione non valida." }, 401);

  try {
    const userClient = createClient(supabaseUrl, getKey("user"), {
      global: { headers: { Authorization: authorization } },
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }
    });
    const { data: userData, error: userError } = await userClient.auth.getUser();
    const userId = userData?.user?.id;
    if (userError || !userId) return json({ ok: false, error: "Sessione non valida." }, 401);

    const body = await request.json().catch(() => null);
    if (!Array.isArray(body?.paths) || body.paths.length === 0 || body.paths.length > MAX_PATHS) {
      return json({ ok: false, error: "Elenco delle immagini non valido." }, 400);
    }
    const scope = ["private", "market", "beauty"].includes(body?.accessScope)
      ? body.accessScope
      : "auto";
    const requestedPaths: string[] = [...new Set((body.paths as unknown[]).filter(isSafeQ4Path))];
    if (!requestedPaths.length) return json({ ok: false, error: "Nessun percorso Q4 valido." }, 400);

    const { data: maintenanceAllowed, error: maintenanceError } =
      await userClient.rpc("nostratopus_access_allowed");
    if (maintenanceError || maintenanceAllowed !== true) {
      return json({ ok: false, error: "NostraTopus è in manutenzione o l'accesso non è autorizzato." }, 503);
    }

    const serviceClient = createClient(supabaseUrl, getKey("service"), {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }
    });

    let rlsAuthorized = new Set<string>();
    if (scope === "private" || scope === "auto") {
      rlsAuthorized = await getRlsAuthorizedQ4Paths(
        userClient.storage,
        BUCKET,
        requestedPaths
      );
    }

    let marketAuthorized = new Set<string>();
    if (scope === "market" || scope === "auto") {
      marketAuthorized = await getMarketAuthorizedPaths(serviceClient, requestedPaths);
    }

    let beautyAuthorized = new Set<string>();
    if (scope === "beauty") {
      beautyAuthorized = await getBeautyTournamentAuthorizedPaths(serviceClient, requestedPaths);
    }

    const authorizedPaths = requestedPaths.filter((path) =>
      rlsAuthorized.has(path) || marketAuthorized.has(path) || beautyAuthorized.has(path)
    );
    if (!authorizedPaths.length) {
      return json({ ok: true, pack: null, tokens: [], deniedPaths: requestedPaths });
    }

    const originals = [...new Set(authorizedPaths.map(originalPath))];
    const { data: cards, error: cardsError } = await serviceClient
      .from("collectible_cards")
      .select("id,storage_path")
      .in("storage_path", originals);
    if (cardsError) throw cardsError;

    const cardByPath = new Map<string, any>(
      (cards || []).map((card: any) => [String(card.storage_path), card])
    );
    const authorizedCards = authorizedPaths
      .map((path) => ({ path, card: cardByPath.get(originalPath(path)) }))
      .filter((item) => item.card?.id);
    if (!authorizedCards.length) {
      return json({ ok: true, pack: null, tokens: [], deniedPaths: requestedPaths });
    }

    const { data: pack, error: packError } = await serviceClient
      .from("nostratopus_encrypted_card_packs")
      .select("id,object_path,sha256,size_bytes,card_count,format_version,algorithm")
      .eq("is_active", true)
      .maybeSingle();
    if (packError) throw packError;
    if (!pack || pack.format_version !== 1 || pack.algorithm !== "AES-256-GCM") {
      return json({ ok: false, error: "Archivio cifrato non disponibile o versione non compatibile." }, 503);
    }

    const cardIds = [...new Set(authorizedCards.map((item) => String(item.card.id)))];
    // One bounded key-index read replaces the per-requested-card lookup plus
    // a separate exact-count query. No decryption key material leaves this function.
    const { data: keyRows, error: keysError } = await serviceClient
      .from("nostratopus_encrypted_card_image_keys")
      .select("card_id")
      .eq("pack_id", pack.id);
    if (keysError) throw keysError;
    const availableIds = new Set((keyRows || []).map((row: any) => String(row.card_id)));
    const availableCards = authorizedCards.filter((item) => availableIds.has(String(item.card.id)));

    if (!availableCards.length) {
      return json({
        ok: true,
        pack: {
          id: pack.id, sha256: pack.sha256, sizeBytes: Number(pack.size_bytes),
          cardCount: Number(pack.card_count), formatVersion: pack.format_version,
          algorithm: pack.algorithm, signedUrl: ""
        },
        tokens: [],
        deniedPaths: requestedPaths
      });
    }

    if (availableIds.size !== Number(pack.card_count)) {
      return json({ ok: false, error: "L'indice delle chiavi del pacchetto non è completo." }, 503);
    }

    const { data: downloadClaim, error: downloadClaimError } = await userClient.rpc(
      "claim_encrypted_card_pack_download",
      { p_pack_id: pack.id }
    );
    if (downloadClaimError) throw downloadClaimError;

    let signedUrl = "";
    let downloadToken = "";
    const downloadStatus = String(downloadClaim?.status || "blocked");
    if (downloadClaim?.allowed === true && typeof downloadClaim.download_token === "string") {
      const { data: signedPack, error: signedPackError } = await serviceClient.storage
        .from("collectible-card-packs")
        .createSignedUrl(pack.object_path, TOKEN_TTL_SECONDS);
      if (signedPackError || !signedPack?.signedUrl) {
        throw signedPackError || new Error("URL temporanea dell'archivio non disponibile.");
      }
      signedUrl = signedPack.signedUrl;
      downloadToken = downloadClaim.download_token;
    }

    const expiresAt = new Date(Date.now() + TOKEN_TTL_SECONDS * 1000).toISOString();
    const tokenRows = [];
    const clientTokens = [];
    for (const item of availableCards) {
      const rawToken = bytesToBase64Url(crypto.getRandomValues(new Uint8Array(32)));
      const tokenHash = await sha256Hex(rawToken);
      tokenRows.push({
        token_hash: tokenHash,
        user_id: userId,
        pack_id: pack.id,
        card_id: item.card.id,
        expires_at: expiresAt
      });
      clientTokens.push({
        path: item.path,
        cardId: item.card.id,
        token: rawToken,
        expiresAt
      });
    }

    const { error: insertError } = await serviceClient
      .from("nostratopus_card_image_unlock_tokens")
      .insert(tokenRows);
    if (insertError) throw insertError;

    return json({
      ok: true,
      pack: {
        id: pack.id,
        signedUrl,
        downloadToken,
        downloadStatus,
        sha256: pack.sha256,
        sizeBytes: Number(pack.size_bytes),
        cardCount: Number(pack.card_count),
        formatVersion: pack.format_version,
        algorithm: pack.algorithm
      },
      tokens: clientTokens,
      deniedPaths: requestedPaths.filter((path) =>
        !availableCards.some((item) => item.path === path)
      )
    });
  } catch (error) {
    console.error("Issue generic encrypted-card image tokens failed:",
      error instanceof Error ? error.message : "unknown");
    return json({ ok: false, error: "Non è stato possibile autorizzare le immagini delle carte." }, 500);
  }
});
