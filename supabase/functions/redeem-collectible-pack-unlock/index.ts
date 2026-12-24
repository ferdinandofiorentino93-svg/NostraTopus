import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const MAX_TOKENS = 5;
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

async function sha256Hex(value: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)));
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, "0")).join("");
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
    // Keep the original single-token shape compatible with older clients while
    // allowing the pack-opening client to redeem all five tokens in one request.
    const legacySingleToken = typeof body?.token === "string" && !Array.isArray(body?.tokens);
    const rawTokens: unknown[] = Array.isArray(body?.tokens)
      ? body.tokens
      : legacySingleToken
        ? [body.token]
        : [];
    if (rawTokens.length === 0 || rawTokens.length > MAX_TOKENS ||
        rawTokens.some((token) => typeof token !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(token))) {
      return json({ ok: false, error: "Elenco dei token di sblocco non valido." }, 400);
    }
    const tokens = rawTokens as string[];
    const uniqueTokens = [...new Set(tokens)];
    if (uniqueTokens.length !== tokens.length) {
      return json({ ok: false, error: "La richiesta contiene token duplicati." }, 400);
    }

    const serviceClient = createClient(supabaseUrl, getKey("service"), {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }
    });
    const tokenHashes = await Promise.all(uniqueTokens.map(sha256Hex));
    const now = new Date().toISOString();

    // Atomic compare-and-set: all supplied tokens must be valid, unexpired,
    // owned by this user, and unused. Each token is still consumed exactly once.
    const { data: redeemed, error: redeemError } = await serviceClient
      .from("nostratopus_pack_unlock_tokens")
      .update({ redeemed_at: now })
      .in("token_hash", tokenHashes)
      .eq("user_id", userId)
      .gt("expires_at", now)
      .is("redeemed_at", null)
      .select("receipt_id,pack_id,card_id,slot");
    if (redeemError) throw redeemError;

    const redeemedRows = Array.isArray(redeemed) ? redeemed : [];
    if (redeemedRows.length !== uniqueTokens.length) {
      return json({
        ok: false,
        error: "Uno o più token sono scaduti, già utilizzati o non autorizzati per questo account. Richiedi un nuovo sblocco."
      }, 403);
    }

    const receiptIds = [...new Set(redeemedRows.map((row: any) => String(row.receipt_id)))];
    const packIds = [...new Set(redeemedRows.map((row: any) => String(row.pack_id)))];
    const slots = redeemedRows.map((row: any) => Number(row.slot));
    if (receiptIds.length !== 1 || packIds.length !== 1 ||
        slots.some((slot) => !Number.isInteger(slot) || slot < 1 || slot > 5) ||
        new Set(slots).size !== slots.length) {
      return json({ ok: false, error: "I token non appartengono alla stessa bustina o contengono slot non validi." }, 403);
    }

    const receiptId = receiptIds[0];
    const packId = packIds[0];
    const cardIds = [...new Set(redeemedRows.map((row: any) => String(row.card_id)))];

    // Receipt ownership and decryption-key reads are independent after the
    // atomic one-use token redemption. Run them together to reduce cold reveal latency.
    const [receiptCardsResult, keyRowsResult] = await Promise.all([
      serviceClient
        .from("nostratopus_pack_open_cards")
        .select("slot,card_id")
        .eq("receipt_id", receiptId)
        .eq("user_id", userId)
        .eq("pack_id", packId)
        .in("slot", slots),
      serviceClient
        .from("nostratopus_encrypted_card_image_keys")
        .select("card_id,key_b64")
        .eq("pack_id", packId)
        .in("card_id", cardIds)
    ]);
    const { data: receiptCards, error: receiptCardsError } = receiptCardsResult;
    const { data: keyRows, error: keyError } = keyRowsResult;
    if (receiptCardsError) throw receiptCardsError;
    if (keyError) throw keyError;

    const cardBySlot = new Map<number, string>(
      (receiptCards || []).map((row: any) => [Number(row.slot), String(row.card_id)] as [number, string])
    );
    for (const row of redeemedRows) {
      if (cardBySlot.get(Number(row.slot)) !== String(row.card_id)) {
        return json({ ok: false, error: "Assegnazione della carta non valida per questa ricevuta." }, 403);
      }
    }

    const keyByCardId = new Map<string, string>(
      (keyRows || [])
        .filter((row: any) => typeof row.key_b64 === "string" && row.key_b64.length > 0)
        .map((row: any) => [String(row.card_id), String(row.key_b64)] as [string, string])
    );
    const keys = redeemedRows
      .map((row: any) => ({
        slot: Number(row.slot),
        cardId: String(row.card_id),
        key: keyByCardId.get(String(row.card_id)) || ""
      }))
      .sort((a, b) => a.slot - b.slot);

    if (keys.some((item) => !item.key)) {
      return json({ ok: false, error: "Chiave della carta non disponibile." }, 503);
    }

    // Legacy callers still receive the original shape.
    if (legacySingleToken) {
      const first = keys[0];
      return json({ ok: true, cardId: first.cardId, slot: first.slot, key: first.key });
    }

    return json({
      ok: true,
      keys,
      redeemedCount: keys.length,
      requestedCount: uniqueTokens.length
    });
  } catch (error) {
    console.error("Redeem pack image unlock tokens failed:", error instanceof Error ? error.message : "unknown");
    return json({ ok: false, error: "Non è stato possibile decifrare le carte." }, 500);
  }
});
