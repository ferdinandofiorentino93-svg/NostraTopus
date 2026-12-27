import { getRlsAuthorizedQ4Paths } from "./authorization.ts";

function assertEquals<T>(actual: T, expected: T, message: string): void {
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(message + "\nActual: " + JSON.stringify(actual) + "\nExpected: " + JSON.stringify(expected));
  }
}

Deno.test("Storage RLS lookup batches paths by folder and matches exact file names", async () => {
  const calls: Array<{ bucket: string; folder: string; options: unknown }> = [];
  const entries: Record<string, Array<{ name: string }>> = {
    "game-q4/profetica": [
      { name: "01-card.webp", id: "file-1" },
      { name: "01-card.webp.backup", id: "file-2" }
    ],
    "game-q4/omega": [
      { name: "41-blade.webp", id: "file-3" },
      { name: "42-locked.webp", id: null }
    ]
  };
  const storage = {
    from(bucket: string) {
      return {
        async list(folder: string, options: unknown) {
          calls.push({ bucket, folder, options });
          return { data: entries[folder] || [], error: null };
        }
      };
    }
  };

  const authorized = await getRlsAuthorizedQ4Paths(storage, "collectible-cards", [
    "game-q4/profetica/01-card.webp",
    "game-q4/profetica/02-not-owned.webp",
    "game-q4/omega/41-blade.webp",
    "game-q4/omega/42-locked.webp"
  ]);

  assertEquals([...authorized].sort(), [
    "game-q4/omega/41-blade.webp",
    "game-q4/omega/42-locked.webp",
    "game-q4/profetica/01-card.webp"
  ], "Only exact file objects returned by Storage RLS should be authorized");
  assertEquals(calls.length, 2, "One Storage list request should be made per folder");
  assertEquals(calls.map((call) => call.folder).sort(), [
    "game-q4/omega",
    "game-q4/profetica"
  ], "The helper should group requests by parent folder");
  assertEquals(calls.every((call) => call.bucket === "collectible-cards"), true, "The expected bucket should be used");
});

Deno.test("Storage list errors fail closed", async () => {
  const storage = {
    from(_bucket: string) {
      return {
        async list(_folder: string, _options: unknown) {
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

Deno.test("Empty path input performs no Storage requests", async () => {
  let calls = 0;
  const storage = {
    from(_bucket: string) {
      return {
        async list(_folder: string, _options: unknown) {
          calls += 1;
          return { data: [], error: null };
        }
      };
    }
  };

  const authorized = await getRlsAuthorizedQ4Paths(storage, "collectible-cards", []);
  assertEquals([...authorized], [], "No paths should be authorized");
  assertEquals(calls, 0, "No Storage requests should be made for an empty batch");
});
