// Source: https://github.com/lichess-org/chess-openings (CC0-1.0).
// Run with Node 24, optionally passing a directory of original a.tsv ... e.tsv.
import { readFile, writeFile } from "node:fs/promises";
import { Chess } from "chess.js";

const revision = "48a8c0e733facfdc9a3723fe882e51ec28014074";
const rows = [],
  positions = [],
  ids = new Map();
function node(fen) {
  const key = fen.split(" ", 4).join(" ");
  if (!ids.has(key)) {
    ids.set(key, positions.length);
    positions.push({ key, names: [], next: {} });
  }
  return ids.get(key);
}
const frequency = new Map();
const root = node(new Chess().fen());
for (const letter of "abcde") {
  const file = letter + ".tsv";
  const data = process.argv[2]
    ? await readFile(process.argv[2] + "/" + file, "utf8")
    : await fetch(
        "https://raw.githubusercontent.com/lichess-org/chess-openings/" +
          revision +
          "/" +
          file,
      ).then((r) => {
        if (!r.ok) throw Error(r.statusText);
        return r.text();
      });
  const [header, ...lines] = data.trim().split(/\r?\n/);
  if (header !== "eco\tname\tpgn") throw Error("Unexpected columns: " + file);
  for (const row of lines) {
    const [eco, name, pgn] = row.split("\t");
    if (!/^[A-E][0-9]{2}$/.test(eco) || !name || !pgn) throw Error(row);
    let id = root;
    for (const san of pgn.split(" ").filter((t) => !/^\d+\.$/.test(t))) {
      const current = positions[id];
      if (!Object.hasOwn(current.next, san)) {
        const game = new Chess(current.key + " 0 1");
        const move = game.move(san, { strict: true });
        if (move.san !== san) throw Error("Noncanonical SAN " + row);
        current.next[san] = node(game.fen());
      }
      const key = id + ":" + san;
      frequency.set(key, (frequency.get(key) ?? 0) + 1);
      id = current.next[san];
    }
    positions[id].names.push(rows.length);
    rows.push({ eco, name, pgn });
  }
}
// Order by coverage in this catalogue, not by popularity in games.
positions.forEach((position, id) => {
  const count = (move) => frequency.get(id + ":" + move);
  position.next = Object.fromEntries(
    Object.entries(position.next).sort(([a], [b]) => count(b) - count(a)),
  );
});
// One record per line keeps the generated file diffable.
const records = (items) =>
  items.map((item) => JSON.stringify(item)).join(",\n");
await writeFile(
  new URL("../openings.json", import.meta.url),
  '{"revision":"' +
    revision +
    '","rows":[\n' +
    records(rows) +
    '],"positions":[\n' +
    records(positions) +
    "]}\n",
);
console.log(
  rows.length,
  "lines,",
  positions.length,
  "positions,",
  positions.filter((p) => p.names.length > 1).length,
  "with multiple names",
);
