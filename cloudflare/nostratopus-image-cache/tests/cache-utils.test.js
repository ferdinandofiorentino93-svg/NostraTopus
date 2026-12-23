import test from "node:test";
import assert from "node:assert/strict";
import {
  COLLECTIBLE_IMAGE_PREFIX, EXPIRY_SAFETY_SECONDS, MAX_IMAGE_CACHE_TTL_SECONDS,
  getImageCacheTtlSeconds, getJwtExpiry, isAllowedCollectibleImagePath
} from "../src/cache-utils.js";

function makeToken(payload) {
  const enc = value => Buffer.from(JSON.stringify(value)).toString("base64url");
  return `${enc({ alg: "HS256", typ: "JWT" })}.${enc(payload)}.signature`;
}

test("restricts requests to safe image paths in the private collectible bucket", () => {
  assert.equal(isAllowedCollectibleImagePath(COLLECTIBLE_IMAGE_PREFIX + "medium/cmp/17-card.webp"), true);
  assert.equal(isAllowedCollectibleImagePath(COLLECTIBLE_IMAGE_PREFIX + "thumbs/profetica/card.avif"), true);
  assert.equal(isAllowedCollectibleImagePath(COLLECTIBLE_IMAGE_PREFIX + "../other-bucket/card.webp"), false);
  assert.equal(isAllowedCollectibleImagePath(COLLECTIBLE_IMAGE_PREFIX + "%2e%2e/other/card.webp"), false);
  assert.equal(isAllowedCollectibleImagePath(COLLECTIBLE_IMAGE_PREFIX + "medium%2f..%2fsecret/card.webp"), false);
  assert.equal(isAllowedCollectibleImagePath("/storage/v1/object/sign/other/card.webp"), false);
  assert.equal(isAllowedCollectibleImagePath(COLLECTIBLE_IMAGE_PREFIX + "medium/card.svg"), false);
});

test("extracts JWT expiry for cache lifetime calculation only", () => {
  assert.equal(getJwtExpiry(makeToken({ exp: 1_800_000_000 })), 1_800_000_000);
  assert.equal(getJwtExpiry("bad-token"), 0);
  assert.equal(getJwtExpiry(makeToken({ sub: "no-exp" })), 0);
});

test("caps TTL and stops caching before signed URL expiry", () => {
  const now = 1_700_000_000;
  assert.equal(getImageCacheTtlSeconds(makeToken({ exp: now + 24 * 3600 }), now), MAX_IMAGE_CACHE_TTL_SECONDS);
  assert.equal(getImageCacheTtlSeconds(makeToken({ exp: now + 300 }), now), 300 - EXPIRY_SAFETY_SECONDS);
  assert.equal(getImageCacheTtlSeconds(makeToken({ exp: now + 30 }), now), 0);
});
