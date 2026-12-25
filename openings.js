import data from "./openings.json" with { type: "json" };
import { localized } from "./opening-names.js";

const { rows, positions } = data;
const index = new Map(positions.map((p) => [p.key, p]));
const lookup = (fen) => index.get(fen.split(" ", 4).join(" "));
function normalize(text) {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/\b\d+\.+/g, " ")
    .replace(/['’]/g, "")
    .replace(/[^\p{L}\d]+/gu, " ")
    .trim();
}
const searchIndex = rows
  .map(({ eco, name, pgn }, id) => {
    const title = localized(name);
    const alias = name.startsWith("Petrov's Defense") ? "защита Петрова" : "";
    return {
      id,
      pgn,
      terms: normalize([eco, name, title, pgn, alias].join(" ")),
    };
  })
  .sort((a, b) => a.pgn.length - b.pgn.length);
function describe(id, includePgn = false) {
  if (id == null) return null;
  const { eco, name, pgn } = rows[id];
  return { eco, name, title: localized(name), ...(includePgn ? { pgn } : {}) };
}
export function searchOpenings({ query, limit = 5, offset = 0 }) {
  if (
    typeof query !== "string" ||
    query.length > 100 ||
    !Number.isInteger(limit) ||
    limit < 1 ||
    limit > 30 ||
    !Number.isInteger(offset) ||
    offset < 0
  )
    throw Error("Проверь параметры поиска");
  const terms = normalize(query).split(" ").filter(Boolean);
  if (!terms.length) return { total: 0, results: [] };
  const matches = searchIndex.filter((row) =>
    terms.every((t) => row.terms.includes(t)),
  );
  return {
    total: matches.length,
    results: matches
      .slice(offset, offset + limit)
      .map((r) => describe(r.id, true)),
  };
}
export function identify(start, history, detail = false) {
  const at = (i) => lookup(i ? history[i - 1].after : start);
  const current = at(history.length);
  for (let ply = history.length; ply >= 0; ply--) {
    const id = at(ply)?.names[0];
    if (id !== undefined)
      return {
        inBook: !!current,
        opening: {
          ...describe(id, detail),
          ply,
          exact: ply === history.length,
        },
      };
  }
  return { inBook: !!current, opening: null };
}
export function bookMoves(game, limit = 5) {
  if (!Number.isInteger(limit) || limit < 1 || limit > 20)
    throw Error("Допустимо от 1 до 20 ходов");
  const node = lookup(game.fen());
  const edges = node && !game.isGameOver() ? Object.entries(node.next) : [];
  return {
    inBook: !!node,
    total: edges.length,
    moves: edges.slice(0, limit).map(([move, to]) => ({
      move,
      ...describe(positions[to].names[0]),
    })),
  };
}
