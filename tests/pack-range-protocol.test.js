import test from "node:test";
import assert from "node:assert/strict";
import {
  buildByteRangeHeader,
  matchesByteContentRange,
  parseByteContentRange
} from "../src/lib/packRangeProtocol.js";

test("builds a single byte range without introducing multiple ranges", () => {
  assert.equal(buildByteRangeHeader(0, 65535), "bytes=0-65535");
  assert.equal(buildByteRangeHeader(128, 255), "bytes=128-255");
  assert.throws(() => buildByteRangeHeader(-1, 10), RangeError);
  assert.throws(() => buildByteRangeHeader(20, 10), RangeError);
});

test("parses valid Content-Range headers and rejects malformed values", () => {
  assert.deepEqual(parseByteContentRange("bytes 0-65535/6303092"), {
    start: 0, end: 65535, total: 6303092
  });
  assert.equal(parseByteContentRange("bytes */6303092"), null);
  assert.equal(parseByteContentRange("bytes 0-65535/*"), null);
  assert.equal(parseByteContentRange("bytes 65536-65535/6303092"), null);
  assert.equal(parseByteContentRange(""), null);
});

test("matches the exact requested encrypted block and total archive size", () => {
  assert.equal(matchesByteContentRange("bytes 140-189/6303092", 140, 189, 6303092), true);
  assert.equal(matchesByteContentRange("bytes 140-190/6303092", 140, 189, 6303092), false);
  assert.equal(matchesByteContentRange("bytes 140-189/6303093", 140, 189, 6303092), false);
  assert.equal(matchesByteContentRange("bytes 0-49/6303092", 140, 189, 6303092), false);
});
