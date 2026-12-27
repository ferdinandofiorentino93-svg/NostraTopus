import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const puzzles = JSON.parse(await readFile(new URL("../src/data/crossword-puzzles.json", import.meta.url), "utf8"));

test("catalogo contiene esattamente 300 griglie distinte", () => {
  assert.equal(puzzles.length, 300);
  const signatures = new Set(puzzles.map(({ mask, clues, answerKey }) =>
    JSON.stringify([mask, clues.map(({ id, direction, row, col, length }) => [id, direction, row, col, length]), answerKey])
  ));
  assert.equal(signatures.size, 300);
});

test("ogni griglia ha dimensioni coerenti e parole incrociate valide", () => {
  for (const puzzle of puzzles) {
    assert.equal(puzzle.mask.length, puzzle.rows);
    assert.ok(puzzle.mask.every((row) => row.length === puzzle.cols));
    assert.ok(puzzle.clues.length >= 6);
    const letters = new Map();
    for (const clue of puzzle.clues) {
      const answer = puzzle.answerKey[clue.id];
      assert.ok(answer, `soluzione mancante per ${puzzle.id}/${clue.id}`);
      assert.equal(answer.length, clue.length);
      for (let offset = 0; offset < clue.length; offset += 1) {
        const row = clue.row + (clue.direction === "down" ? offset : 0);
        const col = clue.col + (clue.direction === "across" ? offset : 0);
        assert.ok(row >= 0 && row < puzzle.rows && col >= 0 && col < puzzle.cols);
        assert.equal(puzzle.mask[row][col], ".");
        const key = `${row},${col}`;
        const previous = letters.get(key);
        if (previous) assert.equal(previous, answer[offset], `incrocio incoerente in griglia ${puzzle.id}`);
        letters.set(key, answer[offset]);
      }
    }
  }
});


const crosswordQuotaMigration = await readFile(
  new URL("../supabase/migrations/20261227183000_fix_crossword_daily_five_game_limit.sql", import.meta.url),
  "utf8"
);
const crosswordPage = await readFile(new URL("../src/CrosswordPage.jsx", import.meta.url), "utf8");
const crosswordRecycleMigration = await readFile(
  new URL("../supabase/migrations/20261227190000_recycle_crossword_grids_after_catalog_exhaustion.sql", import.meta.url),
  "utf8"
);

test("limite parole crociate: cinque nuove partite per ogni giorno italiano", () => {
  assert.ok(crosswordQuotaMigration.toLowerCase().includes("at time zone 'europe/rome'"));
  assert.ok(crosswordQuotaMigration.includes("g.started_at >= v_today_start"));
  assert.ok(crosswordQuotaMigration.includes("g.started_at < v_tomorrow_start"));
  assert.ok(crosswordQuotaMigration.includes("if v_used >= 5 then"));
  assert.ok(crosswordPage.includes("PARTITE OGGI"));
  assert.ok(crosswordPage.includes("limite si azzera a mezzanotte (ora italiana)"));
});

test("parole crociate: il catalogo può essere riutilizzato nei giorni successivi", () => {
  assert.ok(crosswordRecycleMigration.includes("same_day.started_at >= v_today_start"));
  assert.ok(crosswordRecycleMigration.includes("same_day.started_at < v_tomorrow_start"));
  assert.ok(crosswordRecycleMigration.includes("case when exists"));
  assert.ok(crosswordRecycleMigration.includes("pg_catalog.random()"));
  assert.ok(crosswordPage.includes("si riutilizzano quelle dei giorni precedenti"));
});
