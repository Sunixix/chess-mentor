import { Chess } from "chess.js";
export function parseLine(line, fen, game, lines) {
  const match = line.match(
    /depth (\d+).* multipv (\d+) score (cp|mate) (-?\d+).* pv (.+)/,
  );
  if (!match) return;
  const [, d, i, unit, value, pv] = match;
  const board = new Chess(fen),
    moves = [];
  for (const uci of pv.trim().split(" ").slice(0, 8)) {
    try {
      moves.push(board.move(uci).san);
    } catch {
      break;
    }
  }
  lines[i - 1] = {
    depth: +d,
    unit,
    whiteScore: Number(value) * (game.turn() === "w" ? 1 : -1),
    moves,
  };
}
