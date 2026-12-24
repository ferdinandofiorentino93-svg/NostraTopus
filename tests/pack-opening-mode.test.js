import test from "node:test";
import assert from "node:assert/strict";
import {
  PACK_BUTTON_OPENING_DURATION_MS,
  resolvePackButtonOpeningMode
} from "../src/lib/packOpeningMode.js";

test("the button reuses the legacy automatic opening duration", () => {
  assert.equal(PACK_BUTTON_OPENING_DURATION_MS, 1420);
});

test("a normal unopened pack uses the official draw path", () => {
  assert.equal(resolvePackButtonOpeningMode(), "official");
  assert.equal(resolvePackButtonOpeningMode({ packOpenId: null }), "official");
  assert.equal(resolvePackButtonOpeningMode({ packOpenId: "" }), "official");
});

test("admin previews play the animation locally without a draw RPC", () => {
  assert.equal(resolvePackButtonOpeningMode({ adminForcedPreview: true }), "admin-preview");
  assert.equal(
    resolvePackButtonOpeningMode({ adminForcedPreview: true, packOpenId: "existing-receipt" }),
    "admin-preview"
  );
});

test("replaying a prepared pack uses its existing receipt without another draw", () => {
  assert.equal(resolvePackButtonOpeningMode({ packOpenId: "pack-receipt-123" }), "replay");
  assert.equal(
    resolvePackButtonOpeningMode({ packOpenId: "  existing-receipt  " }),
    "replay"
  );
});
