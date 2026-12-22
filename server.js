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

import { join } from "node:path";
const root = fileURLToPath(new URL(".", import.meta.url));
export const port = 37842;
export const base = "http://127.0.0.1:" + port;
const assets = {
  "/cg/": "node_modules/@lichess-org/chessground/dist/",
  "/theme/": "node_modules/@lichess-org/chessground/assets/",
  "/icons/": "node_modules/lucide-static/icons/",
};

// Electron intercepts its existing origin so saved localStorage games remain accessible.
function asset(path) {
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

  if (!name || !existsSync(join(root, name)))
    return new Response(null, { status: 404 });
  const type = {
    js: "text/javascript",
    html: "text/html",
    css: "text/css",
    svg: "image/svg+xml",
  }[name.split(".").pop()];
  return new Response(readFileSync(join(root, name)), {
    headers: {
      "Content-Type": type + "; charset=utf-8",
      "Content-Security-Policy":
        "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; frame-ancestors 'none'",
      "Cache-Control": "no-store",
    },
  });
}
export function createBoard(dir) {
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

  const commands = ["/state", "/analysis", "/change"];
  async function dispatch(path, method, raw, signal) {
    if (path === "/state" && method === "GET") return snapshot(state);
    if (method !== "POST" || !["/analysis", "/change"].includes(path))
      throw Error("Нет такой команды");
    if (raw.length > 200000) throw Error("Слишком большой файл");
    const b = JSON.parse(raw);
    if (path === "/change") {
      change(b);
      return snapshot(state);
    }
    const current = snapshot(state);
    if (b.version !== state.version) throw Error("Позиция изменилась");
    const fen = (b.previous && current.before) || current.fen;
    if (signal?.aborted) throw Error("Cancelled");
    return { fen, lines: await analyse(fen, b.deep ? 17 : 13, signal) };
  }
  async function renderer(request) {
    const url = new URL(request.url);
    if (url.origin !== base) return new Response(null, { status: 403 });
    if (!commands.includes(url.pathname)) return asset(url.pathname);
    try {
      const value = await dispatch(
        url.pathname,
        request.method,
        await request.text(),
        request.signal,
      );
      return Response.json(value, { headers: { "Cache-Control": "no-store" } });
    } catch (e) {
      return Response.json({ error: e.message }, { status: 400 });
    }
  }
  // Loopback is reserved for MCP. No HTML, scripts or browser requests.
  const server = createServer(async (req, res) => {
    res.setHeader("Content-Type", "application/json");
    res.setHeader("Cache-Control", "no-store");
    function send(status, value) {
      res.writeHead(status);
      res.end(JSON.stringify(value));
    }
    if (
      req.headers.host !== "127.0.0.1:" + server.address().port ||
      req.headers.origin ||
      req.headers["sec-fetch-site"] ||
      req.headers["x-chess-mentor"] !== "mcp"
    )
      return send(403, { error: "MCP only" });
    if (!commands.includes(req.url))
      return send(404, { error: "Unknown command" });
    try {
      let raw = "";
      req.setEncoding("utf8");
      for await (const chunk of req) {
        raw += chunk;
        if (raw.length > 200000) throw Error("Слишком большой файл");
      }
      const abort = new AbortController();
      res.on("close", () => abort.abort());
      const value = await dispatch(req.url, req.method, raw, abort.signal);
      send(200, value);
    } catch (e) {
      send(400, { error: e.message });
    }
  });
  return { server, renderer, current: () => snapshot(state) };
}
