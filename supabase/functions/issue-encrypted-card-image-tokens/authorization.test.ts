import { getRlsAuthorizedQ4Paths } from "./authorization.ts";

function assertEquals<T>(actual: T, expected: T, message: string): void {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(message + "\\nActual: " + JSON.stringify(actual) + "\\nExpected: " + JSON.stringify(expected));
  }
}

Deno.test("Storage RLS lookup signs only requested exact Q4 paths in one batch", async () => {
  const calls: Array<{ bucket: string; paths: string[]; expiresIn: number }> = [];
  const storage = {
    from(bucket: string) {
      return {
        async createSignedUrls(paths: string[], expiresIn: number) {
          calls.push({ bucket, paths, expiresIn });
          return {
            data: [
              { path: "game-q4/profetica/01-card.webp", signedUrl: "https://signed/01" },
              { path: "game-q4/profetica/02-not-owned.webp", signedUrl: null, error: "Object not found" },
              { path: "game-q4/omega/41-blade.webp", signedUrl: "https://signed/41" },
              { path: "game-q4/omega/42-locked.webp", signedUrl: "https://signed/42", error: "Not authorized" }
            ],
            error: null
          };
        }
      };
    }
  };

  const authorized = await getRlsAuthorizedQ4Paths(storage, "collectible-cards", [
    "game-q4/profetica/01-card.webp",
    "game-q4/profetica/02-not-owned.webp",
    "game-q4/omega/41-blade.webp",
    "game-q4/omega/42-locked.webp",
    "game-q4/profetica/../../outside.webp",
    "game-q4/profetica/unsafe name.webp"
  ]);

  assertEquals([...authorized].sort(), [
    "game-q4/omega/41-blade.webp",
    "game-q4/profetica/01-card.webp"
  ], "Only exact objects with successful caller-authorized signed URLs should be accepted");
  assertEquals(calls.length, 1, "The helper should make exactly one batched Storage request");
  assertEquals(calls[0].bucket, "collectible-cards", "The expected bucket should be used");
  assertEquals(calls[0].paths, [
    "game-q4/profetica/01-card.webp",
    "game-q4/profetica/02-not-owned.webp",
    "game-q4/omega/41-blade.webp",
    "game-q4/omega/42-locked.webp"
  ], "Only validated exact paths should be sent to Storage");
  assertEquals(calls[0].expiresIn, 60, "Authorization-proof URLs should have a short lifetime");
});

Deno.test("Storage authorization errors fail closed", async () => {
  const storage = {
    from(_bucket: string) {
      return {
        async createSignedUrls(_paths: string[], _expiresIn: number) {
          return { data: null, error: new Error("Storage unavailable") };
        }
      };
    }
  };

  let rejected = false;
  try {
    await getRlsAuthorizedQ4Paths(storage, "collectible-cards", [
      "game-q4/profetica/01-card.webp"
    ]);
  } catch {
    rejected = true;
  }
  assertEquals(rejected, true, "A Storage error must never silently authorize a path");
});

Deno.test("Empty or invalid path input performs no Storage request", async () => {
  let calls = 0;
  const storage = {
    from(_bucket: string) {
      return {
        async createSignedUrls(_paths: string[], _expiresIn: number) {
          calls += 1;
          return { data: [], error: null };
        }
      };
    }
  };

  const authorized = await getRlsAuthorizedQ4Paths(storage, "collectible-cards", [
    "../outside.webp",
    "game-q4/profetica/../../outside.webp",
    ""
  ]);
  assertEquals([...authorized], [], "Invalid paths should never be authorized");
  assertEquals(calls, 0, "No Storage requests should be made for an empty valid batch");
});
