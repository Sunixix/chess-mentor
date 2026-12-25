import { createServer } from "node:http";
import {
  readFileSync,
  writeFileSync,
  mkdirSync,
  renameSync,
  existsSync,
} from "node:fs";
import { fileURLToPath } from "node:url";
import { createCore } from "./board-core.js";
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
  const { commands, dispatch, current, restore } = createCore(
    existsSync(file) ? JSON.parse(readFileSync(file)) : null,
    (s) => {
      writeFileSync(file + ".tmp", JSON.stringify(s));
      renameSync(file + ".tmp", file);
    },
    analyse,
    randomUUID,
  );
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
  return { server, renderer, current, restore };
}
