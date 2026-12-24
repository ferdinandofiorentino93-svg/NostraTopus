import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const MAX_TOKENS = 50;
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
    if (!Array.isArray(body?.tokens) || body.tokens.length === 0 || body.tokens.length > MAX_TOKENS) {
      return json({ ok: false, error: "Elenco dei token non valido." }, 400);
    }
    const tokens = body.tokens as unknown[];
    if (tokens.some((token) => typeof token !== "string" || !/^[A-Za-z0-9_-]{43}$/.test(token))) {
      return json({ ok: false, error: "Uno o più token non sono validi." }, 400);
    }
    const uniqueTokens = [...new Set(tokens as string[])];
    if (uniqueTokens.length !== tokens.length) {
      return json({ ok: false, error: "La richiesta contiene token duplicati." }, 400);
    }

    const serviceClient = createClient(supabaseUrl, getKey("service"), {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }
    });
    const tokenHashes = await Promise.all(uniqueTokens.map(sha256Hex));
    const now = new Date().toISOString();

    // Atomic compare-and-set: a token is redeemed only once, for its owning user.
    const { data: redeemed, error: redeemError } = await serviceClient
      .from("nostratopus_card_image_unlock_tokens")
      .update({ redeemed_at: now })
      .in("token_hash", tokenHashes)
      .eq("user_id", userId)
      .gt("expires_at", now)
      .is("redeemed_at", null)
      .select("token_hash,pack_id,card_id");
    if (redeemError) throw redeemError;

    const redeemedRows = Array.isArray(redeemed) ? redeemed : [];
    if (!redeemedRows.length) {
      return json({ ok: false, error: "Token scaduti, già utilizzati o non autorizzati per questo account." }, 403);
    }

    const packIds = [...new Set(redeemedRows.map((row: any) => String(row.pack_id)))];
    const cardIds = [...new Set(redeemedRows.map((row: any) => String(row.card_id)))];
    const keyRows = [];
    for (const packId of packIds) {
      const rows = redeemedRows.filter((row: any) => String(row.pack_id) === packId);
      const ids = [...new Set(rows.map((row: any) => String(row.card_id)))];
      const { data, error } = await serviceClient
        .from("nostratopus_encrypted_card_image_keys")
        .select("card_id,key_b64")
        .eq("pack_id", packId)
        .in("card_id", ids);
      if (error) throw error;
      (data || []).forEach((row: any) => keyRows.push(row));
    }

    const keyByCardId = new Map(keyRows.map((row: any) => [String(row.card_id), row.key_b64]));
    const keys = redeemedRows
      .map((row: any) => ({
        cardId: String(row.card_id),
        key: keyByCardId.get(String(row.card_id)) || ""
      }))
      .filter((item: any) => item.key);

    return json({
      ok: true,
      keys,
      redeemedCount: redeemedRows.length,
      requestedCount: uniqueTokens.length
    });
  } catch (error) {
    console.error("Redeem generic encrypted-card image tokens failed:",
      error instanceof Error ? error.message : "unknown");
    return json({ ok: false, error: "Non è stato possibile sbloccare le immagini delle carte." }, 500);
  }
});
