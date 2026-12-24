import { readFileSync, writeFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const publicDir = join(here, "..", "public");

function assemble(name, partCount, outputName, expectedBytes) {
  const encoded = Array.from({ length: partCount }, (_, index) =>
    readFileSync(join(here, "arcade-assets", `${name}-${index}.b64`), "utf8").trim()
  ).join("");
  const bytes = Buffer.from(encoded, "base64");
  if (bytes.length !== expectedBytes || bytes.length === 0) {
    throw new Error(`Invalid arcade art asset ${name}: expected ${expectedBytes} bytes, got ${bytes.length}`);
  }
  writeFileSync(join(publicDir, outputName), bytes);
  const digest = createHash("sha256").update(bytes).digest("hex").slice(0, 12);
  console.log(`[arcade-assets] ${outputName}: ${bytes.length} bytes (sha256 ${digest})`);
}

assemble("mary", 4, "arcade-mary.webp", 11124);
assemble("furiosa", 3, "arcade-furiosa.webp", 8964);
