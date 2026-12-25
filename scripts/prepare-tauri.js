import { mkdir, cp, readFile, writeFile, copyFile } from "node:fs/promises";
import { join } from "node:path";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { registerTools } from "../mentor-tools.js";

const dir = "dist/webview";
const out = (name) => join(dir, name);
await mkdir(out("icons"), { recursive: true });
await cp("public", dir, { recursive: true });
const html = await readFile("public/index.html", "utf8");
await writeFile(
  out("index.html"),
  html.replace('src="/app.js"', 'src="/webview.js"'),
);
for (const [, icon] of html.matchAll(/data-i="([\w-]+)"/g))
  await copyFile(
    "node_modules/lucide-static/icons/" + icon + ".svg",
    out("icons/" + icon + ".svg"),
  );
await cp("node_modules/@lichess-org/chessground/dist", out("cg"), {
  recursive: true,
  filter: (f) => !f.endsWith(".map") && !f.endsWith(".ts"),
});
for (const name of ["base", "brown", "cburnett"]) {
  const css = "chessground." + name + ".css";
  await mkdir(out("theme"), { recursive: true });
  await copyFile(
    "node_modules/@lichess-org/chessground/assets/" + css,
    out("theme/" + css),
  );
}
await copyFile("node_modules/chess.js/dist/esm/chess.js", out("chess.js"));
await cp("node_modules/zod/v3", out("zod"), {
  recursive: true,
  filter: (f) =>
    !f.endsWith(".ts") && !f.endsWith(".cjs") && !f.endsWith(".cts"),
});
for (const f of [
  "uci.js",
  "board-core.js",
  "mentor-tools.js",
  "openings.js",
  "opening-names.js",
  "openings.json",
  "src-tauri/webview.js",
]) {
  const contents = await readFile(f, "utf8");
  await writeFile(
    out(f.split("/").at(-1)),
    contents
      .replace('from "chess.js"', 'from "./chess.js"')
      .replace('from "zod"', 'from "./zod/index.js"'),
  );
}
for (const ext of ["js", "wasm"])
  await copyFile(
    "node_modules/stockfish/src/stockfish-17.1-lite-single-03e3232." + ext,
    out("fish." + ext),
  );

// Obtain JSON schemas directly from the same SDK registrations as Electron.
const mcp = new McpServer({ name: "chess-mentor", version: "1.3.0" });
registerTools(
  (...args) => mcp.tool(...args),
  () => {
    throw Error("Schema export only");
  },
);
const [a, b] = InMemoryTransport.createLinkedPair();
const client = new Client({ name: "build", version: "1" });
await mcp.connect(a);
await client.connect(b);
await writeFile(
  "src-tauri/tools.json",
  JSON.stringify(await client.listTools()),
);
await client.close();
await mcp.close();

await mkdir("dist/notices", { recursive: true });
for (const [name, src] of Object.entries({
  "Chess-Mentor": "LICENSE",
  stockfish: "node_modules/stockfish/Copying.txt",
  "Stockfish-Authors": "node_modules/stockfish/AUTHORS",
  "chess.js": "node_modules/chess.js/LICENSE",
  chessground: "node_modules/@lichess-org/chessground/LICENSE",
  lucide: "node_modules/lucide-static/LICENSE",
  zod: "node_modules/zod/LICENSE",
}))
  await copyFile(src, "dist/notices/" + name + ".txt");
await writeFile(
  "dist/notices/openings.txt",
  "Lichess chess-openings · CC0-1.0\nhttps://github.com/lichess-org/chess-openings\n",
);
