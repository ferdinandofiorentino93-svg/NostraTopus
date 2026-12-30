import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

import {
  getTopoloniGoatCardStoragePath,
  getTopoloniGoatCardThumbnailUrl,
  getTopoloniGoatThumbnailPath
} from "../src/lib/topoloniGoatImages.js";

test("Topoloni Goat costruisce i percorsi compatti dal percorso originale della carta", () => {
  const card = { id: "card-1", storage_path: "troops/example.webp" };
  assert.equal(getTopoloniGoatCardStoragePath(card), "troops/example.webp");
  assert.equal(getTopoloniGoatThumbnailPath(card), "goat-thumbs/troops/example.webp");
  assert.equal(getTopoloniGoatCardStoragePath({ storage_path: "game-q4/troops/example.webp" }), "troops/example.webp");
});

test("la plancia preferisce la miniatura compatta e usa Q4 solo come fallback", () => {
  const card = { id: "card-1", storage_path: "troops/example.webp" };
  const path = "goat-thumbs/troops/example.webp";
  assert.equal(getTopoloniGoatCardThumbnailUrl(card, {
    [path]: "https://cdn.example/thumb.webp",
    "game-q4/troops/example.webp": "https://cdn.example/full.webp"
  }), "https://cdn.example/thumb.webp");
  assert.equal(getTopoloniGoatCardThumbnailUrl(card, {
    "game-q4/troops/example.webp": "https://cdn.example/full.webp"
  }), "https://cdn.example/full.webp");
  assert.equal(getTopoloniGoatCardThumbnailUrl({ name: "no image" }, {}), "");
});

test("un Commander senza miniatura compatta recupera l'illustrazione Q4 originale", async () => {
  const source = await readFile(
    new URL("../src/TopoloniGoatPage.jsx", import.meta.url),
    "utf8"
  );
  assert.ok(source.includes("commandersWithoutThumbnail"));
  assert.ok(source.includes('getGameImagePath(getTopoloniGoatCardStoragePath(card),"q4")'));
  assert.ok(source.includes('getSharedImageUrls(originalPaths,{accessScope:"private"})'));
  assert.ok(source.includes("Object.assign(nextImages,originalUrls)"));
});
test("l'endpoint firma immagini compatte solo dopo aver verificato sessione e autorizzazioni", async () => {
  const source = await readFile(
    new URL("../supabase/functions/topoloni-goat-thumbnail-urls/index.ts", import.meta.url),
    "utf8"
  );
  assert.match(source, /auth\.getUser\(\)/);
  assert.match(source, /nostratopus_access_allowed/);
  assert.match(source, /profiles/);
  assert.match(source, /role === "admin"/);
  assert.match(source, /username.*toLowerCase\(\).*vullex/s);
  assert.match(source, /user_collectible_cards/);
  assert.match(source, /rarity_key === "profetica"/);
  assert.match(source, /game_type === "commander"/);
  assert.match(source, /rarity_key === "forbidden"/);
  assert.match(source, /createSignedUrls/);
  assert.match(source, /collectible_asset_signed_url_cache/);
  assert.match(source, /SIGNED_URL_TTL_SECONDS = 6 \* 60 \* 60/);
});

test("CardThumbnail usa davvero il percorso originale quando richiesto", async () => {
  const source = await readFile(
    new URL("../src/TopoloniGoatMatchUI.jsx", import.meta.url),
    "utf8"
  );
  assert.ok(source.includes("const preferredUrl = preferOriginal ? (originalUrl || thumbnailUrl) : (thumbnailUrl || originalUrl);"));
  assert.ok(source.includes("const fallbackUrl = preferOriginal ? thumbnailUrl : originalUrl;"));
  assert.ok(source.includes("onError={() => {"));
  assert.ok(source.includes("setFailedPreferredUrl(preferredUrl)"));
});
