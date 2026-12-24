import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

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
    const token = typeof body?.token === "string" ? body.token : "";
    if (!/^[A-Za-z0-9_-]{43}$/.test(token)) {
      return json({ ok: false, error: "Token di sblocco non valido." }, 400);
    }

    const serviceClient = createClient(supabaseUrl, getKey("service"), {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }
    });
    const tokenHash = await sha256Hex(token);
    const now = new Date().toISOString();

    // Atomic compare-and-set: concurrent replays can redeem this token only once.
    const { data: redeemed, error: redeemError } = await serviceClient
      .from("nostratopus_pack_unlock_tokens")
      .update({ redeemed_at: now })
      .eq("token_hash", tokenHash)
      .eq("user_id", userId)
      .gt("expires_at", now)
      .is("redeemed_at", null)
      .select("receipt_id,pack_id,card_id,slot")
      .maybeSingle();
    if (redeemError) throw redeemError;
    if (!redeemed) {
      return json({ ok: false, error: "Token scaduto, già utilizzato o non autorizzato per questo account." }, 403);
    }

    const { data: receiptCard, error: receiptCardError } = await serviceClient
      .from("nostratopus_pack_open_cards")
      .select("card_id")
      .eq("receipt_id", redeemed.receipt_id)
      .eq("user_id", userId)
      .eq("pack_id", redeemed.pack_id)
      .eq("slot", redeemed.slot)
      .maybeSingle();
    if (receiptCardError) throw receiptCardError;
    if (!receiptCard || receiptCard.card_id !== redeemed.card_id) {
      return json({ ok: false, error: "Assegnazione della carta non valida." }, 403);
    }

    const { data: keyRecord, error: keyError } = await serviceClient
      .from("nostratopus_encrypted_card_image_keys")
      .select("key_b64")
      .eq("pack_id", redeemed.pack_id)
      .eq("card_id", redeemed.card_id)
      .maybeSingle();
    if (keyError) throw keyError;
    if (!keyRecord?.key_b64) return json({ ok: false, error: "Chiave della carta non disponibile." }, 503);

    return json({
      ok: true,
      cardId: redeemed.card_id,
      slot: redeemed.slot,
      key: keyRecord.key_b64
    });
  } catch (error) {
    console.error("Redeem pack image unlock token failed:", error instanceof Error ? error.message : "unknown");
    return json({ ok: false, error: "Non è stato possibile decifrare la carta." }, 500);
  }
});
