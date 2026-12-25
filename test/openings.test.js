import { test } from "node:test";
import assert from "node:assert/strict";
import { Chess } from "chess.js";
import { identify, bookMoves, searchOpenings } from "../openings.js";
import { readFileSync } from "node:fs";

const start = new Chess().fen();
function game(pgn) {
  const g = new Chess();
  g.loadPgn(pgn);
  return g;
}
test("Classification follows the position, including transpositions and castling rights", () => {
  const a = game("1. d4 Nf6 2. c4 e6 3. Nc3 Bb4");
  const b = game("1. c4 e6 2. Nc3 Nf6 3. d4 Bb4");
  const opening = identify(start, a.history({ verbose: true }));
  assert.equal(opening.opening.eco, "E20");
  assert.deepEqual(identify(start, b.history({ verbose: true })), opening);
  assert.equal(
    identify(b.fen().replace(/\d+ \d+$/, "45 64"), []).opening.eco,
    "E20",
  );
  assert.equal(identify(b.fen().replace("KQkq", "KQ"), []).opening, null);
  assert.equal(identify(b.fen().replace(" w ", " b "), []).opening, null);
  assert.deepEqual(bookMoves(a), bookMoves(b));
  assert.deepEqual(identify(start, []), { opening: null, inBook: true });
});
test("Leaving theory keeps the last named ancestor without suggesting stale moves", () => {
  const g = game("1. d4 d5 2. c4 dxc4 3. e4 h6 4. Ke2");
  const result = identify(start, g.history({ verbose: true }));
  assert.equal(result.inBook, false);
  assert.equal(result.opening.exact, false);
  assert.equal(result.opening.eco, "D20");
  assert.equal(identify(g.fen(), []).opening, null);
  assert.deepEqual(bookMoves(g).moves, []);
});
test("Catalogue search handles ECO, Russian and English titles and pagination", () => {
  const find = (query) => searchOpenings({ query, limit: 1 }).results[0];
  assert.equal(find("Найдорф").eco, "B90");
  assert.equal(find("d20").pgn, "1. d4 d5 2. c4 dxc4");
  assert.equal(find("Queen’s Gambit Accepted").eco, "D20");
  assert.equal(find("Сицилианская защита").pgn, "1. e4 c5");
  assert.notDeepEqual(
    searchOpenings({ query: "B90", offset: 1, limit: 1 }).results[0],
    find("B90"),
  );
  assert.equal(find("zzz-no-exact-result"), undefined);
});
test("All indexed continuations are legal and reach their stored position", () => {
  const { positions, rows } = JSON.parse(
    readFileSync(new URL("../openings.json", import.meta.url)),
  );
  const seen = new Set();
  for (const { key, next, names } of positions) {
    for (const id of names) seen.add(id);
    for (const [san, to] of Object.entries(next)) {
      const g = new Chess(key + " 0 1");
      assert.equal(g.move(san, { strict: true }).san, san);
      assert.equal(g.fen().split(" ", 4).join(" "), positions[to].key);
    }
  }
  assert.equal(seen.size, rows.length);
});
