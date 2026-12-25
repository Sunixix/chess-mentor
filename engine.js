import { parseLine } from "./uci.js";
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
      parseLine(line, fen, game, lines);
    });
    child.stdin.write("uci\n");
  });
}
