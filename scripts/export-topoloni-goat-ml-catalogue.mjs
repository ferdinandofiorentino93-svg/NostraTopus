#!/usr/bin/env node
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";

const supabaseUrl = process.env.SUPABASE_URL || process.env.VITE_SUPABASE_URL;
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!supabaseUrl || !serviceKey) {
  throw new Error("Imposta SUPABASE_URL (o VITE_SUPABASE_URL) e SUPABASE_SERVICE_ROLE_KEY nell'ambiente locale. Non usare mai la service key nel frontend.");
}

const args = process.argv.slice(2);
const outputIndex = args.indexOf("--output");
const outputPath = outputIndex >= 0 ? args[outputIndex + 1] : "training/topoloni-goat-catalogue.json";
const client = createClient(supabaseUrl, serviceKey, {
  auth: { persistSession: false, autoRefreshToken: false }
});

const cards = [];
const pageSize = 500;
for (let offset = 0; ; offset += pageSize) {
  const { data, error } = await client
    .from("collectible_cards")
    .select("*")
    .range(offset, offset + pageSize - 1);
  if (error) throw new Error("Esportazione catalogo fallita: " + error.message);
  cards.push(...(data || []));
  if (!data || data.length < pageSize) break;
}

const allowedTypes = new Set(["troop", "spell", "event", "commander"]);
const playable = cards.filter(card => {
  const type = String(card.game_type || card.topoloni_goat_type || "").toLowerCase();
  return allowedTypes.has(type) && String(card.rarity_key || "").toLowerCase() !== "forbidden";
});

if (playable.filter(card => ["troop", "truppa"].includes(String(card.game_type || card.topoloni_goat_type || "").toLowerCase())).length < 12) {
  throw new Error("Il catalogo esportato non contiene almeno 12 Truppe giocabili.");
}

await mkdir(path.dirname(outputPath), { recursive: true });
await writeFile(outputPath, JSON.stringify({
  exportedAt: new Date().toISOString(),
  source: "public.collectible_cards",
  cards: playable
}, null, 2) + "\n", "utf8");

console.log("Catalogo esportato: " + playable.length + " carte -> " + outputPath);
console.log("La service key è stata usata solo localmente e non è stata scritta nel file.");
