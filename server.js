import { createServer } from "node:http";
import {
  readFileSync,
  writeFileSync,
  mkdirSync,
  renameSync,
  existsSync,
} from "node:fs";
import { fileURLToPath } from "node:url";
import { Chess } from "chess.js";
import { analyse } from "./engine.js";
import { randomUUID } from "node:crypto";
import { spawn } from "node:child_process";
process.chdir(fileURLToPath(new URL(".", import.meta.url)));
const port = Number(process.env.CHESS_PORT || 37841);
const host = "127.0.0.1:" + port,
  url = "http://" + host;
const dir = process.env.CHESS_DATA || ".data";
mkdirSync(dir, { recursive: true });
const file = dir + "/board.json";
let state = existsSync(file)
  ? JSON.parse(readFileSync(file))
  : {
      start: new Chess().fen(),
      moves: [],
      index: 0,
      version: randomUUID(),
      marks: [],
    };
function replay(s) {
  const game = new Chess(s.start);
  for (const san of s.moves.slice(0, s.index)) game.move(san);
  return game;
}
let cached;
function snapshot(s) {
  if (cached?.version === s.version) return cached;
  const game = replay(s),
    hist = game.history({ verbose: true });
  return (cached = {
    ...s,
    fen: game.fen(),
    last: hist.at(-1)?.san,
    before: hist.at(-1)?.before,
    pgn: game.pgn(),
    turn: game.turn(),
    over: game.isGameOver(),
  });
}
function save(next) {
  const s = { ...next, version: randomUUID() };
  writeFileSync(file + ".tmp", JSON.stringify(s));
  renameSync(file + ".tmp", file);
  state = s;
}
function change(b) {
  if (b.version !== state.version)
    throw Error("Позиция уже изменилась. Повтори ход.");
  const game = replay(state);
  let { start, moves, index } = state,
    marks = [];
  switch (b.type) {
    case "move": {
      if (game.isGameOver()) throw Error("Партия завершена");
      const san = game.move(b.move).san;
      if (moves[index] !== san) moves = [...moves.slice(0, index), san];
      index++;
      break;
    }
    case "go":
      if (!Number.isInteger(b.index) || b.index < 0 || b.index > moves.length)
        throw Error("Нет такого хода");
      index = b.index;
      break;
    case "import": {
      const g = new Chess();
      if (b.fen) g.load(b.fen);
      if (b.pgn) g.loadPgn(b.pgn);
      moves = g.history();
      index = moves.length;
      start = g.history({ verbose: true })[0]?.before || g.fen();
      break;
    }
    case "mark":
      marks = b.marks.map(({ orig, dest, brush }) => {
        if (
          !/^[a-h][1-8]$/.test(orig) ||
          (dest && !/^[a-h][1-8]$/.test(dest)) ||
          !["green", "red", "blue", "yellow"].includes(brush)
        )
          throw Error("Некорректная стрелка");
        return { orig, dest, brush };
      });
      break;
    default:
      throw Error("Неизвестная команда");
  }
  save({ start, moves, index, marks });
}
const assets = {
  "/cg/": "node_modules/@lichess-org/chessground/dist/",
  "/theme/": "node_modules/@lichess-org/chessground/assets/",
  "/icons/": "node_modules/lucide-static/icons/",
};
export const server = createServer(async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader(
    "Content-Security-Policy",
    "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'",
  );
  const json = (obj, status = 200) => {
    res.writeHead(status, { "Content-Type": "application/json" });
    res.end(JSON.stringify(obj));
  };
  try {
    if (
      req.headers.host !== host ||
      (req.headers.origin && req.headers.origin !== url) ||
      req.headers["sec-fetch-site"] === "cross-site"
    )
      return json({}, 403);
    const path = req.url;
    if (path === "/state") return json(snapshot(state));
    if (
      req.method === "POST" &&
      req.headers["content-type"] === "application/json"
    ) {
      let raw = "";
      req.setEncoding("utf8");
      for await (const chunk of req) {
        raw += chunk;
        if (raw.length > 200000) throw Error("Слишком большой файл");
      }
      const b = JSON.parse(raw);
      if (path === "/change") {
        change(b);
        return json(snapshot(state));
      }
      if (path === "/analysis") {
        const current = snapshot(state);
        if (b.version !== state.version)
          return json({ error: "Позиция изменилась" }, 409);
        const abort = new AbortController();
        res.on("close", () => abort.abort());
        const fen = (b.previous && current.before) || current.fen;
        const lines = await analyse(fen, b.deep ? 17 : 13, abort.signal);
        return json({ fen, lines });
      }
    }
    let name =
      path === "/"
        ? "public/index.html"
        : path === "/chess.js"
          ? "node_modules/chess.js/dist/esm/chess.js"
          : null;
    if (/^\/[a-z\d-]+\.(css|js)$/.test(path) && !name) name = "public" + path;
    for (const [prefix, folder] of Object.entries(assets))
      if (
        path.startsWith(prefix) &&
        /^[\w.-]+\.(css|js|svg)$/.test(path.slice(prefix.length))
      )
        name = folder + path.slice(prefix.length);
    if (!name || !existsSync(name)) return json({}, 404);
    res.setHeader(
      "Content-Type",
      {
        js: "text/javascript",
        html: "text/html",
        css: "text/css",
        svg: "image/svg+xml",
      }[name.split(".").pop()] + "; charset=utf-8",
    );
    res.end(readFileSync(name));
  } catch (e) {
    json({ error: e.message }, 400);
  }
});
server.listen(port, "127.0.0.1", () => {
  console.log("Chess Mentor • " + url);
  if (process.argv.includes("--open")) {
    const cmd =
      process.platform === "win32"
        ? "explorer.exe"
        : process.platform === "darwin"
          ? "open"
          : "xdg-open";
    spawn(cmd, [url], { stdio: "ignore" }).on("error", () => console.log(url));
  }
});
