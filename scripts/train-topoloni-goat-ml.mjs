#!/usr/bin/env node
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { trainGoatMlModel } from "../src/topoloni-goat-ml.js";

function argument(name, fallback) {
  const index = process.argv.indexOf(name);
  return index >= 0 ? process.argv[index + 1] : fallback;
}

const inputPath = argument("--input", "training/topoloni-goat-selfplay.jsonl");
const outputPath = argument("--output", "public/models/topoloni-goat/model.json");
const epochs = Math.max(1, Math.min(300, Number(argument("--epochs", "40")) || 40));
const learningRate = Math.max(0.0001, Math.min(0.05, Number(argument("--learning-rate", "0.003")) || 0.003));
const hiddenSize = Math.max(8, Math.min(64, Number(argument("--hidden", "24")) || 24));
const raw = await readFile(inputPath, "utf8");
const records = raw.split(/\r?\n/).filter(Boolean).map((line, index) => {
  try {
    return JSON.parse(line);
  } catch {
    throw new Error("JSONL non valido alla riga " + (index + 1));
  }
});

const model = trainGoatMlModel(records, {
  epochs,
  learningRate,
  hiddenSize,
  seed: 20261230
});
await mkdir(path.dirname(outputPath), { recursive: true });
await writeFile(outputPath, JSON.stringify(model, null, 2) + "\n", "utf8");

const summary = model.trainingSummary;
console.log(JSON.stringify({
  model: outputPath,
  algorithm: model.algorithm,
  stateSamples: summary.stateSamples,
  deckSamples: summary.deckSamples,
  epochs: summary.epochs,
  stateFinalValidationRmse: summary.stateHistory.at(-1)?.validationRmse,
  deckFinalValidationRmse: summary.deckHistory.at(-1)?.validationRmse
}, null, 2));
