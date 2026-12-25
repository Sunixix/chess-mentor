import { review } from "../public/evaluation.js";
import { test } from "node:test";
import assert from "node:assert/strict";
import { createBoard, base } from "../server.js";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
test("Local board, engine and MCP", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "mentor-"));
  const { server, renderer } = createBoard(dir);
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const port = String(server.address().port);
  const env = { ...process.env, CHESS_PORT: port };
  const client = new Client({ name: "test", version: "1" });
  t.after(async () => {
    await client.close();
    server.close();
    rmSync(dir, { recursive: true, force: true });
  });

  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: ["mcp.js"],
      env,
    }),
  );
  const call = async (name, args = {}) => {
    const result = await client.callTool({ name, arguments: args });
    if (result.isError) throw Error(result.content[0].text);
    return JSON.parse(result.content[0].text);
  };
  const url = "http://127.0.0.1:" + port;
  assert.equal((await fetch(url + "/")).status, 403);
  assert.equal((await fetch(url + "/state")).status, 403);
  assert.equal(
    (await fetch(url + "/", { headers: { "X-Chess-Mentor": "mcp" } })).status,
    404,
  );
  assert.equal((await renderer(new Request(base + "/"))).status, 200);

  assert.equal(
    (
      await fetch(url + "/state", {
        headers: { "X-Chess-Mentor": "mcp", origin: "https://example.com" },
      })
    ).status,
    403,
  );
  let s = await call("get_position", { analysis: false });
  const old = s.version;
  await assert.rejects(call("make_move", { version: old, move: "d5" }));
  for (const move of ["d4", "d5", "c4", "dxc4", "e4"])
    s = await call("make_move", { version: s.version, move });
  await assert.rejects(call("navigate", { version: old, index: 0 }));
  s = await call("get_position");
  assert.equal(s.last, "e4");
  assert.equal(s.currentLines.length, 3);
  assert.equal(s.previousLines.length, 3);
  assert.equal(s.opening.eco, "D20");
  const book = await call("get_opening");
  assert.equal(book.opening.exact, true);
  assert.match(book.opening.name, /Saduleto/);
  assert.equal(book.version, s.version);
  const theory = await call("get_book_moves", {
    version: s.version,
    limit: 20,
  });
  assert.ok(
    theory.moves.some((m) => m.move === "e5" && m.name.includes("McDonnell")),
  );
  assert.ok(!("pgn" in theory) && !("nodes" in theory));
  const preview = await call("get_book_moves", { line: ["e5"], limit: 1 });
  assert.equal(preview.moves.length, 1);
  assert.equal(preview.version, s.version);
  await assert.rejects(call("get_book_moves", { version: old }));
  await assert.rejects(call("get_book_moves", { line: ["e4"] }));
  const search = await call("search_openings", { query: "Найдорф", limit: 1 });
  assert.equal(search.results[0].eco, "B90");
  assert.equal(
    (await call("get_position", { analysis: false })).version,
    s.version,
  );
  s = await call("navigate", { version: s.version, index: 4 });
  assert.equal(s.last, "dxc4");
  s = await call("annotate", {
    version: s.version,
    marks: [{ orig: "b1", dest: "c3", brush: "green" }],
  });
  assert.equal(s.marks.length, 1);
  s = await call("make_move", { version: s.version, move: "Nc3" });
  for (const key of ["nodes", "path", "moves", "pgn"])
    assert.equal(key in s, false);
  s = await call("get_position", { analysis: false, history: true });
  assert.match(s.pgn, /Nc3/);
  assert.deepEqual(s.moves, ["d4", "d5", "c4", "dxc4", "Nc3"]);
  assert.equal(s.marks.length, 0);
});

test("Variations persist and replay without duplicate nodes", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "mentor-tree-"));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  let board = createBoard(dir);
  const change = async (type, params = {}) => {
    const response = await board.renderer(
      new Request(base + "/change", {
        method: "POST",
        body: JSON.stringify({
          type,
          version: board.current().version,
          ...params,
        }),
      }),
    );
    const result = await response.json();
    assert.equal(response.status, 200, result.error);
    return result;
  };
  await change("import", { pgn: "1. e4 e5 2. Nf3" });
  await change("go", { index: 1 });
  await change("move", { move: "c5" });
  const item = await change("move", { move: "Nc3" });
  board = createBoard(dir);
  assert.deepEqual(board.current().moves, ["e4", "c5", "Nc3"]);
  await change("go", { index: 1 });
  let s = await change("move", { move: "e5" });
  assert.equal(s.nodes.length, 6);
  assert.deepEqual(s.moves, ["e4", "e5", "Nf3"]);
  await change("import");
  await change("restore", { item });
  s = await change("select", { node: 2 });
  assert.equal(s.index, 2);
  assert.equal(s.moves[2], "Nf3");
  assert.equal((await change("select", { node: 5 })).last, "Nc3");
  assert.equal(
    (
      await change("restore", {
        item: { start: s.start, index: 1, moves: ["d4", "d5"] },
      })
    ).last,
    "d4",
  );
});
test("Move verdicts use the mover's perspective", () => {
  const cp = (whiteScore) => ({ whiteScore, unit: "cp", moves: ["e4"] });
  assert.equal(review(cp(10), cp(-200), "d4", "b").level, "bad");
  assert.equal(review(cp(-10), cp(55), "d5", "w").level, "warn");
  assert.equal(review(cp(-10), cp(-200), "d5", "w").level, "good");
  assert.match(
    review(cp(20), { unit: "mate", whiteScore: 2 }, "f6", "w").text,
    /Допущен мат/,
  );
});
