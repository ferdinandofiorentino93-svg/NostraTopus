import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const TOKEN_TTL_SECONDS = 10 * 60;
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

    const { data: slots, error: slotsError } = await serviceClient
      .from("nostratopus_pack_open_cards")
      .select("slot,card_id")
      .eq("receipt_id", packOpenId)
      .eq("user_id", userId)
      .eq("pack_id", receipt.pack_id)
      .order("slot", { ascending: true });
    if (slotsError) throw slotsError;
    if (!Array.isArray(slots) || slots.length !== 5 ||
        slots.some((row: any, index: number) => row.slot !== index + 1 || !row.card_id)) {
      return json({ ok: false, error: "Le cinque assegnazioni della bustina non sono complete." }, 409);
    }

    const cardIds = [...new Set(slots.map((row: any) => String(row.card_id)))];
    const { data: keys, error: keysError } = await serviceClient
      .from("nostratopus_encrypted_card_image_keys")
      .select("card_id")
      .eq("pack_id", receipt.pack_id)
      .in("card_id", cardIds);
    if (keysError) throw keysError;
    const availableKeys = new Set((keys || []).map((row: any) => String(row.card_id)));
    if (cardIds.some((cardId) => !availableKeys.has(cardId))) {
      return json({ ok: false, error: "Materiale di decifratura non disponibile per questa bustina." }, 503);
    }

    const { data: pack, error: packError } = await serviceClient
      .from("nostratopus_encrypted_card_packs")
      .select("id,object_path,sha256,size_bytes,card_count,format_version,algorithm")
      .eq("id", receipt.pack_id)
      .maybeSingle();
    if (packError) throw packError;
    if (!pack || Number(pack.card_count) < 1 || pack.format_version !== 1 || pack.algorithm !== "AES-256-GCM") {
      return json({ ok: false, error: "Archivio cifrato non disponibile o versione non compatibile." }, 503);
    }

    // Replace any earlier unredeemed set for this exact receipt. A token itself
    // remains one-use; only the owner of the actual draw can request a fresh set.
    const { count: totalKeyCount, error: totalKeyCountError } = await serviceClient
      .from("nostratopus_encrypted_card_image_keys")
      .select("card_id", { count: "exact", head: true })
      .eq("pack_id", receipt.pack_id);
    if (totalKeyCountError) throw totalKeyCountError;
    if (Number(totalKeyCount) !== Number(pack.card_count)) {
      return json({ ok: false, error: "Le chiavi dell'archivio cifrato non sono complete." }, 503);
    }

    const { error: deleteError } = await serviceClient
      .from("nostratopus_pack_unlock_tokens")
      .delete()
      .eq("receipt_id", packOpenId)
      .eq("user_id", userId);
    if (deleteError) throw deleteError;

    const expiresAt = new Date(Date.now() + TOKEN_TTL_SECONDS * 1000).toISOString();
    const encoder = new TextEncoder();
    const tokenRows = [];
    const clientTokens = [];
    for (const row of slots) {
      const rawToken = bytesToBase64Url(crypto.getRandomValues(new Uint8Array(32)));
      const tokenHash = await sha256Hex(rawToken);
      tokenRows.push({
        token_hash: tokenHash,
        receipt_id: packOpenId,
        user_id: userId,
        pack_id: receipt.pack_id,
        card_id: row.card_id,
        slot: row.slot,
        expires_at: expiresAt
      });
      clientTokens.push({ slot: row.slot, cardId: row.card_id, token: rawToken, expiresAt });
    }
    const { error: insertError } = await serviceClient
      .from("nostratopus_pack_unlock_tokens")
      .insert(tokenRows);
    if (insertError) throw insertError;

    const { data: signed, error: signedError } = await serviceClient.storage
      .from("collectible-card-packs")
      .createSignedUrl(pack.object_path, TOKEN_TTL_SECONDS);
    if (signedError || !signed?.signedUrl) throw signedError || new Error("URL temporanea dell'archivio non disponibile.");

    return json({
      ok: true,
      pack: {
        id: pack.id,
        signedUrl: signed.signedUrl,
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
