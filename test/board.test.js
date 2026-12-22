import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
test("Local board, engine and MCP", async (t) => {
  const dir = mkdtempSync(join(tmpdir(), "mentor-"));
  const env = { ...process.env, CHESS_PORT: "37849", CHESS_DATA: dir };
  const child = spawn(process.execPath, ["server.js"], { env });
  const client = new Client({ name: "test", version: "1" });
  t.after(async () => {
    await client.close();
    child.kill();
    rmSync(dir, { recursive: true, force: true });
  });
  await once(child.stdout, "data");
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
  const url = "http://127.0.0.1:37849";
  assert.equal(
    (
      await fetch(url + "/state", {
        headers: { origin: "https://example.com" },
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
  console.log("After e4", s.currentLines[0]);
  s = await call("navigate", { version: s.version, index: 4 });
  assert.equal(s.last, "dxc4");
  s = await call("annotate", {
    version: s.version,
    marks: [{ orig: "b1", dest: "c3", brush: "green" }],
  });
  assert.equal(s.marks.length, 1);
  s = await call("make_move", { version: s.version, move: "Nc3" });
  assert.deepEqual(s.moves, ["d4", "d5", "c4", "dxc4", "Nc3"]);
  assert.equal(s.marks.length, 0);
});
