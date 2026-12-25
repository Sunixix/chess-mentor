// End-to-end upgrade check using only a synthetic temporary Electron profile.
import { _electron as electron } from "playwright-core";
import { testWebview } from "./webview-harness.js";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { resolve, join } from "node:path";
import { Chess } from "chess.js";
import assert from "node:assert/strict";
const profile = mkdtempSync(join(tmpdir(), "mentor-upgrade-"));
const bundle = resolve(
  process.env.MENTOR_TEST_BUNDLE || "src-tauri/target/release",
);
const electronApp = await electron.launch({
  args: [".", "--user-data-dir=" + profile],
  timeout: 18000,
});
const start = new Chess().fen();
try {
  const page = await electronApp.firstWindow();
  await page.waitForSelector("cg-board", { timeout: 8000 });
  await page.evaluate((start) => {
    localStorage.setItem(
      "games",
      JSON.stringify([{ name: "Из Electron", start, moves: ["d4"], index: 1 }]),
    );
    localStorage.setItem("meter", "true");
  }, start);
  await page.click("#input");
  await page.fill("textarea", "1. e4 c5");
  await page.click("#ok");
  await page
    .locator("#moves .active", { hasText: "c5" })
    .waitFor({ timeout: 5000 });
  await page.click("#save");
  await page.fill("#body input", "Сицилианская");
  await page.click("#ok");
  await page
    .getByText("Партия сохранена · Сицилианская")
    .waitFor({ timeout: 5000 });
} finally {
  await electronApp.close();
}
const previous = readFileSync(join(profile, "board/board.json"), "utf8");
const app = await testWebview(bundle, profile);
const client = new Client({ name: "old-mcp", version: "1" });
try {
  const page = await app.firstWindow();
  await page
    .locator("#moves .active", { hasText: "c5" })
    .waitFor({ timeout: 10000 });
  assert.ok(await page.locator("#meter").isVisible());
  await page.click("#library");
  await page.locator("#entries button", { hasText: "Из Electron" }).waitFor();
  await page.locator("#entries button", { hasText: "Сицилианская" }).waitFor();
  assert.equal(
    previous,
    readFileSync(join(profile, "board/board.json"), "utf8"),
  );
  await page.click("#home");
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [resolve("mcp.js")],
      env: { ...process.env, CHESS_PORT: String(app.port) },
    }),
  );
  const call = async (name, args = {}) => {
    const result = await client.callTool({ name, arguments: args });
    assert.ok(!result.isError, result.content[0].text);
    return JSON.parse(result.content[0].text);
  };
  const pos = await call("get_position");
  assert.equal(pos.currentLines.length, 3);
  assert.equal(pos.previousLines.length, 3);
  assert.equal((await call("get_opening")).opening.eco, "B20");
  await call("make_move", { move: "Nf3", version: pos.version });
  await page.locator("#moves .active", { hasText: "Nf3" }).waitFor();
  const conf = await page.evaluate(() =>
    window.__TAURI__.core.invoke("config", { toml: false }),
  );
  assert.equal(
    JSON.parse(conf).mcpServers["chess-mentor"].command,
    join(bundle, "chess-mentor-mcp.exe"),
  );
  const square = await page.locator("cg-board").boundingBox();
  const drag = (x, y) =>
    page.mouse.move(
      square.x + (square.width * (x + 0.5)) / 8,
      square.y + (square.height * (y + 0.5)) / 8,
      { steps: 10 },
    );
  await drag(3, 1);
  await page.mouse.down();
  await drag(3, 2);
  await page.mouse.up();
  await page.locator("#moves .active", { hasText: "d6" }).waitFor();
  const after = await call("get_position", { analysis: false, history: true });
  assert.deepEqual(after.moves, ["e4", "c5", "Nf3", "d6"]);
  await page.keyboard.press("Control+s");
  await page.waitForSelector("#body input");
  await page.keyboard.press("Escape");
  await page.keyboard.press("Control+Alt+s");
  await page
    .getByText("Сохранить позицию", { exact: true })
    .filter({ visible: true })
    .last()
    .waitFor();
  await page.waitForSelector("dialog[open] input");
  await page.keyboard.press("Escape");
  await page.click("#output");
  assert.match(await page.locator("#body textarea").inputValue(), /Nf3 d6/);
  await page.keyboard.press("Escape");
  await page.reload();
  await page.locator("#moves .active", { hasText: "d6" }).waitFor();
  assert.equal(
    (await call("get_position", { analysis: false })).fen,
    after.fen,
  );
  console.log(
    "Upgrade, old MCP, config, Stockfish, drag, shortcuts, export and reload OK",
  );
} finally {
  await client.close();
  await app.close();
}
