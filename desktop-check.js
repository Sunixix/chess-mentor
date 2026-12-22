import { _electron as electron } from "playwright-core";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import assert from "node:assert/strict";
const executablePath = resolve("dist/win-unpacked/Chess Mentor.exe");
const profile = mkdtempSync(join(tmpdir(), "chess-mentor-test-"));
const app = await electron.launch({
  executablePath,
  args: ["--user-data-dir=" + profile],
  timeout: 18000,
});
const client = new Client({ name: "desktop-test", version: "1" });
try {
  const page = await app.firstWindow({ timeout: 15000 });
  page.on("pageerror", (err) => console.error(err.message));
  await page.waitForSelector("cg-board", { timeout: 6000 });
  assert.equal((await fetch("http://127.0.0.1:37842/")).status, 403);
  await page.waitForFunction(
    () => document.getElementById("status").textContent.includes("Ход"),
    null,
    { timeout: 5000 },
  );
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0].webContents.send(
      "board-action",
      "importFile",
      "1. d4 d5 2. c4 dxc4 3. e4",
    ),
  );
  await page.locator(".active", { hasText: "e4" }).waitFor({ timeout: 5000 });
  await client.connect(
    new StdioClientTransport({
      command: executablePath,
      args: [resolve("dist/win-unpacked/resources/app/mcp.js")],
      env: { ...process.env, ELECTRON_RUN_AS_NODE: "1", CHESS_PORT: "37842" },
    }),
  );
  const call = async (name, args = {}) => {
    const result = await client.callTool({ name, arguments: args });
    if (result.isError) throw Error(result.content[0].text);
    return JSON.parse(result.content[0].text);
  };
  const s = await call("get_position");
  assert.equal(s.last, "e4");
  assert.equal(s.currentLines.length, 3);
  assert.equal(s.previousLines.length, 3);
  await call("make_move", { version: s.version, move: "e5" });
  await page.locator(".active", { hasText: "e5" }).waitFor({ timeout: 5000 });
  await page.click("#toggle");
  await page.waitForSelector("#lines button", { timeout: 10000 });
  console.log("Packaged desktop, MCP and Stockfish OK");
} finally {
  await client.close();
  await app.close();
}
