import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const TOKEN_TTL_SECONDS = 10 * 60;
const PACK_SIGNED_URL_CACHE_MAX_ENTRIES = 3;
const PACK_SIGNED_URL_REFRESH_MARGIN_MS = 30_000;
const packSignedUrlCache = new Map<string, { signedUrl: string; expiresAt: number }>();
const packSignedUrlPending = new Map<string, Promise<string>>();

async function getCachedPackSignedUrl(serviceClient: any, pack: any): Promise<string> {
  const packId = String(pack?.id || "");
  if (!packId) throw new Error("Archivio cifrato senza identificativo.");

  const cached = packSignedUrlCache.get(packId);
  if (cached && cached.expiresAt > Date.now() + PACK_SIGNED_URL_REFRESH_MARGIN_MS) {
    packSignedUrlCache.delete(packId);
    packSignedUrlCache.set(packId, cached);
    return cached.signedUrl;
  }

  const pending = packSignedUrlPending.get(packId);
  if (pending) return pending;

  const request = (async () => {
    const { data, error } = await serviceClient.storage
      .from("collectible-card-packs")
      .createSignedUrl(pack.object_path, TOKEN_TTL_SECONDS);
    if (error || !data?.signedUrl) {
      throw error || new Error("URL temporanea dell'archivio non disponibile.");
    }

    packSignedUrlCache.set(packId, {
      signedUrl: data.signedUrl,
      expiresAt: Date.now() + TOKEN_TTL_SECONDS * 1000
    });
    while (packSignedUrlCache.size > PACK_SIGNED_URL_CACHE_MAX_ENTRIES) {
      const oldest = packSignedUrlCache.keys().next().value;
      if (!oldest) break;
      packSignedUrlCache.delete(oldest);
    }
    return data.signedUrl;
  })();

  packSignedUrlPending.set(packId, request);
  try {
    return await request;
  } finally {
    if (packSignedUrlPending.get(packId) === request) {
      packSignedUrlPending.delete(packId);
    }
  }
}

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
    const packOpenId = typeof body?.packOpenId === "string" ? body.packOpenId : "";
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(packOpenId)) {
      return json({ ok: false, error: "Ricevuta bustina non valida." }, 400);
    }

    const serviceClient = createClient(supabaseUrl, getKey("service"), {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }
    });

    const { data: receipt, error: receiptError } = await serviceClient
      .from("nostratopus_pack_open_receipts")
      .select("id,user_id,pack_id,card_count,created_at")
      .eq("id", packOpenId)
      .eq("user_id", userId)
      .maybeSingle();
    if (receiptError) throw receiptError;
    if (!receipt || receipt.card_count !== 5) {
      return json({ ok: false, error: "La ricevuta non appartiene a questo account o non è valida." }, 404);
    }

    // These reads are independent once the signed receipt has supplied pack_id.
    // Keep every check, but avoid three serial PostgREST round-trips on a cold reveal.
    const [slotsResult, packResult, keysResult] = await Promise.all([
      serviceClient
        .from("nostratopus_pack_open_cards")
        .select("slot,card_id")
        .eq("receipt_id", packOpenId)
        .eq("user_id", userId)
        .eq("pack_id", receipt.pack_id)
        .order("slot", { ascending: true }),
      serviceClient
        .from("nostratopus_encrypted_card_packs")
        .select("id,object_path,sha256,size_bytes,card_count,format_version,algorithm")
        .eq("id", receipt.pack_id)
        .maybeSingle(),
      serviceClient
        .from("nostratopus_encrypted_card_image_keys")
        .select("card_id")
        .eq("pack_id", receipt.pack_id)
    ]);
    const { data: slots, error: slotsError } = slotsResult;
    const { data: pack, error: packError } = packResult;
    const { data: keyRows, error: keysError } = keysResult;
    if (slotsError) throw slotsError;
    if (packError) throw packError;
    if (keysError) throw keysError;
    if (!Array.isArray(slots) || slots.length !== 5 ||
        slots.some((row: any, index: number) => row.slot !== index + 1 || !row.card_id)) {
      return json({ ok: false, error: "Le cinque assegnazioni della bustina non sono complete." }, 409);
    }
    if (!pack || Number(pack.card_count) < 1 || pack.format_version !== 1 || pack.algorithm !== "AES-256-GCM") {
      return json({ ok: false, error: "Archivio cifrato non disponibile o versione non compatibile." }, 503);
    }

    const cardIds = [...new Set(slots.map((row: any) => String(row.card_id)))];
    const availableKeys = new Set((keyRows || []).map((row: any) => String(row.card_id)));
    if (cardIds.some((cardId) => !availableKeys.has(cardId))) {
      return json({ ok: false, error: "Materiale di decifratura non disponibile per questa bustina." }, 503);
    }
    if (availableKeys.size !== Number(pack.card_count)) {
      return json({ ok: false, error: "Le chiavi dell'archivio cifrato non sono complete." }, 503);
    }

    // Replace any earlier token set for this exact receipt. Tokens remain
    // one-use; only the owner of the actual draw can request a fresh set.

    const { error: deleteError } = await serviceClient
      .from("nostratopus_pack_unlock_tokens")
      .delete()
      .eq("receipt_id", packOpenId)
      .eq("user_id", userId);
    if (deleteError) throw deleteError;

    const expiresAt = new Date(Date.now() + TOKEN_TTL_SECONDS * 1000).toISOString();
    const encoder = new TextEncoder();
    const generatedTokens = await Promise.all(slots.map(async (row: any) => {
      const rawToken = bytesToBase64Url(crypto.getRandomValues(new Uint8Array(32)));
      const tokenHash = await sha256Hex(rawToken);
      return {
        row,
        rawToken,
        tokenHash
      };
    }));
    const tokenRows = generatedTokens.map(({ row, tokenHash }) => ({
      token_hash: tokenHash,
      receipt_id: packOpenId,
      user_id: userId,
      pack_id: receipt.pack_id,
      card_id: row.card_id,
      slot: row.slot,
      expires_at: expiresAt
    }));
    const clientTokens = generatedTokens.map(({ row, rawToken }) => ({
      slot: row.slot,
      cardId: row.card_id,
      token: rawToken,
      expiresAt
    }));

    // URL signing is independent of the token insert and can run alongside it.
    const signedUrlRequest = getCachedPackSignedUrl(serviceClient, pack).then(
      (signedUrl) => ({ signedUrl, error: null as unknown }),
      (error) => ({ signedUrl: "", error })
    );
    const { error: insertError } = await serviceClient
      .from("nostratopus_pack_unlock_tokens")
      .insert(tokenRows);
    if (insertError) {
      // Consume a possible signing rejection as well: the failed DB insert
      // must not leave an unhandled promise rejection in the Edge isolate.
      await signedUrlRequest;
      throw insertError;
    }

    const signedResult = await signedUrlRequest;
    if (signedResult.error || !signedResult.signedUrl) {
      throw signedResult.error || new Error("URL temporanea dell'archivio non disponibile.");
    }
    const signedUrl = signedResult.signedUrl;

    return json({
      ok: true,
      pack: {
        id: pack.id,
        signedUrl,
        sha256: pack.sha256,
        sizeBytes: Number(pack.size_bytes),
        cardCount: pack.card_count,
        formatVersion: pack.format_version,
        algorithm: pack.algorithm
      },
      tokens: clientTokens
    });
  } catch (error) {
    console.error("Issue pack image unlock tokens failed:", error instanceof Error ? error.message : "unknown");
    return json({ ok: false, error: "Non è stato possibile autorizzare le immagini di questa bustina." }, 500);
  }
});
