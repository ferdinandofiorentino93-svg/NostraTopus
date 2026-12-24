import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2";

const SOURCE_BUCKET = "collectible-cards";
const PACK_BUCKET = "collectible-card-packs";
const EXPECTED_CARD_COUNT = 126;
const DOWNLOAD_CONCURRENCY = 10;
const encoder = new TextEncoder();

const corsHeaders = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-nt-pack-build-token",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Max-Age": "3600",
  "Cache-Control": "no-store, private"
};

function jsonResponse(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...corsHeaders, "Content-Type": "application/json" }
  });
}

function getServiceKey(): string {
  const legacy = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  if (legacy) return legacy;
  const keysRaw = Deno.env.get("SUPABASE_SECRET_KEYS");
  if (keysRaw) {
    try {
      const keys = JSON.parse(keysRaw);
      if (typeof keys?.default === "string") return keys.default;
    } catch { /* Continue to the explicit configuration error below. */ }
  }
  throw new Error("Chiave server Supabase non configurata.");
}

function getPublishableKey(): string {
  const legacy = Deno.env.get("SUPABASE_ANON_KEY");
  if (legacy) return legacy;
  const direct = Deno.env.get("SUPABASE_PUBLISHABLE_KEY");
  if (direct) return direct;
  const keysRaw = Deno.env.get("SUPABASE_PUBLISHABLE_KEYS");
  if (keysRaw) {
    try {
      const keys = JSON.parse(keysRaw);
      if (typeof keys?.default === "string") return keys.default;
    } catch { /* Continue to the explicit configuration error below. */ }
  }
  throw new Error("Chiave pubblica Supabase non configurata.");
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = "";
  const chunkSize = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    binary += String.fromCharCode(...bytes.subarray(offset, Math.min(offset + chunkSize, bytes.length)));
  }
  return btoa(binary);
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

async function sha256Hex(value: string): Promise<string> {
  const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(value)));
  return bytesToHex(digest);
}

function concatenate(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const output = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    output.set(part, offset);
    offset += part.length;
  }
  return output;
}

async function authorizeBuild(request: Request, serviceClient: any, supabaseUrl: string, publishableKey: string) {
  const authorization = request.headers.get("Authorization");
  if (authorization) {
    const userClient = createClient(supabaseUrl, publishableKey, {
      global: { headers: { Authorization: authorization } },
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }
    });
    const { data: userData, error: userError } = await userClient.auth.getUser();
    if (userError || !userData?.user?.id) return { ok: false as const };
    const { data: profile, error: profileError } = await serviceClient
      .from("profiles")
      .select("role")
      .eq("id", userData.user.id)
      .maybeSingle();
    if (profileError) throw profileError;
    return profile?.role === "admin"
      ? { ok: true as const, createdBy: userData.user.id }
      : { ok: false as const };
  }

  // One-time internal authorization used only for the initial server-side build.
  const oneTimeToken = request.headers.get("x-nt-pack-build-token");
  if (!oneTimeToken || oneTimeToken.length < 32) return { ok: false as const };
  const tokenHash = await sha256Hex(oneTimeToken);
  const { data: consumed, error: tokenError } = await serviceClient
    .from("nostratopus_pack_build_tokens")
    .delete()
    .eq("id", 1)
    .eq("token_hash", tokenHash)
    .gt("expires_at", new Date().toISOString())
    .select("id")
    .maybeSingle();
  if (tokenError) throw tokenError;
  return consumed ? { ok: true as const, createdBy: null } : { ok: false as const };
}

async function downloadAndEncryptCards(serviceClient: any, cards: Array<{ id: string; storage_path: string }>) {
  const encryptedEntries: Array<{
    cardId: string;
    iv: string;
    offset: number;
    cipherBytes: number;
    plainBytes: number;
    contentType: string;
    ciphertext: Uint8Array;
  }> = [];
  const keyRows: Array<{ card_id: string; key_b64: string }> = [];

  for (let start = 0; start < cards.length; start += DOWNLOAD_CONCURRENCY) {
    const batch = cards.slice(start, start + DOWNLOAD_CONCURRENCY);
    const results = await Promise.all(batch.map(async (card) => {
      const sourcePath = "game-q4/" + String(card.storage_path).replace(/^\/+/, "");
      const { data: blob, error } = await serviceClient.storage.from(SOURCE_BUCKET).download(sourcePath);
      if (error || !blob) {
        throw new Error("Immagine Q4 non disponibile per la carta " + card.id + ": " + (error?.message || "file assente"));
      }
      const plain = new Uint8Array(await blob.arrayBuffer());
      if (!plain.length) throw new Error("Immagine Q4 vuota per la carta " + card.id + ".");

      const rawKey = crypto.getRandomValues(new Uint8Array(32));
      const iv = crypto.getRandomValues(new Uint8Array(12));
      const cryptoKey = await crypto.subtle.importKey("raw", rawKey, { name: "AES-GCM" }, false, ["encrypt"]);
      const ciphertext = new Uint8Array(await crypto.subtle.encrypt({
        name: "AES-GCM",
        iv,
        additionalData: encoder.encode(card.id),
        tagLength: 128
      }, cryptoKey, plain));

      return {
        cardId: card.id,
        iv: bytesToBase64(iv),
        plainBytes: plain.byteLength,
        cipherBytes: ciphertext.byteLength,
        contentType: blob.type || "image/webp",
        ciphertext,
        keyRow: { card_id: card.id, key_b64: bytesToBase64(rawKey) }
      };
    }));

    for (const result of results) {
      keyRows.push(result.keyRow);
      encryptedEntries.push({
        cardId: result.cardId,
        iv: result.iv,
        offset: 0,
        cipherBytes: result.cipherBytes,
        plainBytes: result.plainBytes,
        contentType: result.contentType,
        ciphertext: result.ciphertext
      });
    }
  }

  let payloadOffset = 0;
  for (const entry of encryptedEntries) {
    entry.offset = payloadOffset;
    payloadOffset += entry.cipherBytes;
  }

  const manifest = {
    format: "NOSTRATOPUS-ENCRYPTED-CARD-PACK",
    version: 1,
    cipher: "AES-256-GCM",
    keyPolicy: "SERVER-ONLY-PER-CARD",
    createdAt: new Date().toISOString(),
    cardCount: encryptedEntries.length,
    payloadOffsetBase: "first-byte-after-header",
    entries: encryptedEntries.map(({ cardId, iv, offset, cipherBytes, plainBytes, contentType }) => ({
      cardId, iv, offset, cipherBytes, plainBytes, contentType
    }))
  };
  const manifestBytes = encoder.encode(JSON.stringify(manifest));
  const prefix = new Uint8Array(8);
  prefix.set([0x4e, 0x54, 0x50, 0x4b], 0); // NTPK
  new DataView(prefix.buffer).setUint32(4, manifestBytes.byteLength, false);
  const fileBytes = concatenate([prefix, manifestBytes, ...encryptedEntries.map((entry) => entry.ciphertext)]);
  return { fileBytes, keyRows, cardCount: encryptedEntries.length };
}

Deno.serve(async (request: Request) => {
  if (request.method === "OPTIONS") return new Response("ok", { headers: corsHeaders });
  if (request.method !== "POST") return jsonResponse({ ok: false, error: "Metodo non supportato." }, 405);

  const supabaseUrl = Deno.env.get("SUPABASE_URL");
  if (!supabaseUrl) return jsonResponse({ ok: false, error: "URL Supabase non configurato." }, 500);

  try {
    const serviceClient = createClient(supabaseUrl, getServiceKey(), {
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false }
    });
    const auth = await authorizeBuild(request, serviceClient, supabaseUrl, getPublishableKey());
    if (!auth.ok) return jsonResponse({ ok: false, error: "Operazione riservata all'amministratore." }, 403);

    const { data: cards, error: cardsError } = await serviceClient
      .from("collectible_cards")
      .select("id,storage_path")
      .not("storage_path", "is", null)
      .order("id", { ascending: true });
    if (cardsError) throw cardsError;
    if (!Array.isArray(cards) || cards.length !== EXPECTED_CARD_COUNT) {
      return jsonResponse({
        ok: false,
        error: "Il catalogo è cambiato: attese " + EXPECTED_CARD_COUNT + " carte, trovate " + (cards?.length ?? 0) + ". Nessun pacchetto è stato creato."
      }, 409);
    }
    if (cards.some((card: any) => typeof card.storage_path !== "string" || !card.storage_path.trim())) {
      return jsonResponse({ ok: false, error: "Una o più carte non hanno un percorso immagine Q4." }, 409);
    }

    const { fileBytes, keyRows, cardCount } = await downloadAndEncryptCards(serviceClient, cards);
    const packId = crypto.randomUUID();
    const objectPath = "packs/" + packId + ".ntpack";
    const digest = new Uint8Array(await crypto.subtle.digest("SHA-256", fileBytes));
    const sha256 = bytesToHex(digest);

    const { error: uploadError } = await serviceClient.storage
      .from(PACK_BUCKET)
      .upload(objectPath, fileBytes, {
        contentType: "application/octet-stream",
        cacheControl: "31536000",
        upsert: false
      });
    if (uploadError) throw uploadError;

    try {
      const { error: packError } = await serviceClient
        .from("nostratopus_encrypted_card_packs")
        .insert({
          id: packId,
          object_path: objectPath,
          format_version: 1,
          algorithm: "AES-256-GCM",
          card_count: cardCount,
          size_bytes: fileBytes.byteLength,
          sha256,
          is_active: false,
          created_by: auth.createdBy
        });
      if (packError) throw packError;

      const keyRecords = keyRows.map((row) => ({ ...row, pack_id: packId }));
      const { error: keyError } = await serviceClient
        .from("nostratopus_encrypted_card_image_keys")
        .insert(keyRecords);
      if (keyError) throw keyError;

      const { error: deactivateError } = await serviceClient
        .from("nostratopus_encrypted_card_packs")
        .update({ is_active: false })
        .eq("is_active", true);
      if (deactivateError) throw deactivateError;

      const { error: activateError } = await serviceClient
        .from("nostratopus_encrypted_card_packs")
        .update({ is_active: true })
        .eq("id", packId);
      if (activateError) throw activateError;
    } catch (persistError) {
      await serviceClient.from("nostratopus_encrypted_card_image_keys").delete().eq("pack_id", packId);
      await serviceClient.from("nostratopus_encrypted_card_packs").delete().eq("id", packId);
      await serviceClient.storage.from(PACK_BUCKET).remove([objectPath]);
      throw persistError;
    }

    return jsonResponse({
      ok: true,
      packId,
      cardCount,
      bytes: fileBytes.byteLength,
      mebibytes: Number((fileBytes.byteLength / (1024 * 1024)).toFixed(3)),
      sha256,
      algorithm: "AES-256-GCM",
      keyStorage: "server-only",
      objectPath
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Errore sconosciuto.";
    console.error("Encrypted collectible card pack build failed:", message);
    return jsonResponse({ ok: false, error: "Creazione del pacchetto cifrato non riuscita." }, 500);
  }
});
