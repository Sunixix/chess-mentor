import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createInterface } from "node:readline";
import { Chess } from "chess.js";
const engine = fileURLToPath(
  new URL(
    "./node_modules/stockfish/src/stockfish-17.1-lite-single-03e3232.js",
    import.meta.url,
  ),
);
export function analyse(fen, depth = 14, signal) {
  const game = new Chess(fen);
  if (game.isGameOver()) return Promise.resolve([]);
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [engine], {
      env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
      windowsHide: true,
      stdio: ["pipe", "pipe", "ignore"],
    });
    const lines = [];
    const timer = setTimeout(() => done(new Error("Stockfish timeout")), 30000);
    function cancel() {
      done(new Error("Cancelled"));
    }
    function done(error) {
      clearTimeout(timer);
      signal?.removeEventListener("abort", cancel);
      child.kill();
      if (error) reject(error);
      else resolve(lines);
    }
    signal?.addEventListener("abort", cancel, { once: true });
    child.on("error", done);
    child.stdin.on("error", done);
    child.on("exit", () => done(new Error("Stockfish stopped")));
    createInterface({ input: child.stdout }).on("line", (line) => {
      if (line === "uciok")
        child.stdin.write(
          "setoption name MultiPV value 3\nposition fen " +
            fen +
            "\ngo depth " +
            depth +
            "\n",
        );
      if (line.startsWith("bestmove")) done();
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
    });
    child.stdin.write("uci\n");
  });
}
