import { _electron as electron } from "playwright-core";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import assert from "node:assert/strict";
import { testWebview } from "./scripts/webview-harness.js";
const tauri = process.argv.includes("--tauri");
const source = process.argv.includes("--source");
const bundle =
  process.env.MENTOR_TEST_BUNDLE ||
  (tauri ? "src-tauri/target/release" : "dist/win-unpacked");
const executablePath = source ? undefined : resolve(bundle, "Chess Mentor.exe");
const profile = mkdtempSync(join(tmpdir(), "chess-mentor-test-"));
const app = tauri
  ? await testWebview(resolve(bundle), profile)
  : await electron.launch({
      executablePath,
      args: [...(source ? ["."] : []), "--user-data-dir=" + profile],
      timeout: 18000,
    });
const client = new Client({ name: "desktop-test", version: "1" });
try {
  const page = await app.firstWindow({ timeout: 15000 });
  page.on("pageerror", (err) => console.error(err.message));
  if (tauri) await page.reload();
  await page.waitForSelector("cg-board", { timeout: 8000 });
  assert.equal(
    (await fetch("http://127.0.0.1:" + (app.port ?? 37842) + "/")).status,
    403,
  );
  await page.waitForFunction(
    () => document.getElementById("status").textContent.includes("Ход"),
    null,
    { timeout: 5000 },
  );
  if (tauri) {
    await page.click("#input");
    await page.fill("textarea", "1. d4 d5 2. c4 dxc4 3. e4");
    await page.click("#ok");
  } else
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
      command: tauri
        ? resolve(bundle, "chess-mentor-mcp.exe")
        : (executablePath ?? process.execPath),
      args: tauri
        ? []
        : [
            source
              ? resolve("mcp.js")
              : resolve(bundle, "resources/app/mcp.js"),
          ],
      env: {
        ...process.env,
        ELECTRON_RUN_AS_NODE: "1",
        CHESS_PORT: String(app.port ?? 37842),
      },
    }),
  );
  const call = async (name, args = {}) => {
    const result = await client.callTool({ name, arguments: args });
    if (result.isError) throw Error(result.content[0].text);
    return JSON.parse(result.content[0].text);
  };
  assert.equal((await client.listTools()).tools.length, 7);
  const position0 = await call("get_position", { analysis: false });
  const marked = await call("annotate", {
    version: position0.version,
    marks: [{ orig: "e7", dest: "e5", brush: "green" }],
  });
  assert.equal(marked.marks.length, 1);
  await assert.rejects(
    call("navigate", { version: position0.version, index: 0 }),
  );
  await page.waitForTimeout(1200);
  const missing = await page.evaluate(async () => {
    const names = Array.from(
      document.querySelectorAll("i[data-i]"),
      (el) => el.dataset.i,
    );
    const ok = await Promise.all(
      names.map((name) => fetch("/icons/" + name + ".svg").then((r) => r.ok)),
    );
    return names.filter((_, i) => !ok[i]);
  });
  assert.deepEqual(missing, []);
  assert.match(await page.innerText("#book-title"), /Принятый ферзевый гамбит/);
  assert.equal((await call("get_opening")).opening.eco, "D20");
  await page.click("#book");
  await page
    .locator("#book-results button", { hasText: "Мак-Доннелла" })
    .click({ timeout: 5000 });
  await page
    .locator("#moves .active", { hasText: "e5" })
    .waitFor({ timeout: 5000 });
  assert.equal((await call("get_book_moves", { limit: 1 })).moves.length, 1);
  await page.click("#prev");
  await page
    .locator("#moves .active", { hasText: "e4" })
    .waitFor({ timeout: 5000 });
  const s = await call("get_position");
  assert.equal(s.last, "e4");
  assert.equal(s.currentLines.length, 3);
  assert.equal(s.previousLines.length, 3);
  await call("make_move", { version: s.version, move: "e5" });
  await page.locator(".active", { hasText: "e5" }).waitFor({ timeout: 5000 });
  await page.click("#toggle");
  await page.waitForSelector("#lines button", { timeout: 10000 });
  await page.waitForSelector("#review[data-level]:not([data-level=''])", {
    timeout: 15000,
  });
  await page.click("#meter-toggle");
  await page.waitForSelector("#meter", { timeout: 3000 });
  await page.waitForFunction(
    () => document.getElementById("score").textContent.includes("."),
    null,
    { timeout: 10000 },
  );
  const board = await page.locator("#board").boundingBox();
  const bar = await page.locator("#meter").boundingBox();
  assert.ok(
    Math.abs(board.width - board.height) < 1 &&
      Math.abs(board.height - bar.height) < 1 &&
      bar.x < board.x,
  );
  await page.click("#flip");
  assert.ok(await page.locator("#meter.flipped").count());
  await page.click("#toggle");
  const current = await call("get_position", { analysis: false });
  const branch = await call("navigate", { index: 4, version: current.version });
  await call("make_move", { move: "Nc3", version: branch.version });
  await page.locator(".active", { hasText: "Nc3" }).waitFor({ timeout: 5000 });
  assert.equal(await page.evaluate(() => localStorage.getItem("games")), null);
  const beforeSave = await call("get_position", { analysis: false });
  await page.click("#save-position");
  await page.fill("#body input", "Центр");
  await page.click("#ok");
  await page.getByText("Позиция сохранена · Центр").waitFor({ timeout: 5000 });
  await page.click("#save");
  await page.fill("#body input", "Тест");
  await page.click("#ok");
  await page.getByText("Партия сохранена · Тест").waitFor({ timeout: 5000 });
  await page.click("#new");
  await page.waitForSelector("#moves p", { timeout: 3000 });
  await page.click("#library");
  await page
    .locator("#entries button", { hasText: "Тест" })
    .waitFor({ timeout: 5000 });
  await page.fill("#query", "Центр");
  assert.equal(await page.locator("#entries button").count(), 0);
  await page.click("#positions");
  await page.locator("#entries button", { hasText: "Центр" }).click();
  await page.waitForSelector("#workspace", { timeout: 5000 });
  const position = await call("get_position", { analysis: false });
  assert.equal(position.fen, beforeSave.fen);
  assert.equal(position.index, 0);
  await page.click("#library");
  await page.click("#games");
  await page.locator("#entries button", { hasText: "Тест" }).click();
  await page.waitForSelector("#workspace", { timeout: 5000 });
  await page.locator(".active", { hasText: "Nc3" }).waitFor({ timeout: 5000 });
  await page.locator("#moves button", { hasText: "e4" }).click();
  await page.click("#next");
  await page.locator(".active", { hasText: "e5" }).waitFor({ timeout: 5000 });
  await page.click("#book");
  await page.fill("#book-query", "Найдорф");
  assert.equal(
    (await call("search_openings", { query: "Найдорф", limit: 1 })).results[0]
      .eco,
    "B90",
  );
  await page
    .locator("#book-results button", { hasText: "B90" })
    .first()
    .click({ timeout: 5000 });
  await page
    .getByText("Дебют · B90", { exact: true })
    .waitFor({ timeout: 5000 });
  assert.equal((await call("get_opening")).opening.eco, "B90");
  assert.ok(await page.locator("#moves button", { hasText: "dxc4" }).count());
  await page.click("#library");
  await page.click("#home");
  assert.ok(await page.locator("#moves .active").isVisible());
  // Simulate reopening the library after upgrading from the localStorage format.
  await page.evaluate(() => {
    const start = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
    localStorage.setItem(
      "games",
      JSON.stringify([
        { name: "Первая партия", start, moves: ["e4"], index: 1 },
        { name: "Авто · d4", start, moves: ["d4"], index: 1 },
      ]),
    );
  });
  await page.reload();
  await page.waitForSelector("#moves .active", { timeout: 5000 });
  await page.click("#library");
  await page.waitForSelector("#entries button", { timeout: 5000 });
  assert.equal(await page.locator("#entries button").count(), 2);
  await page.click("#legacy");
  assert.equal(await page.locator("#entries button").count(), 1);
  await page.click("#games");
  await page.locator("#entries button", { hasText: "Первая партия" }).click();
  // Loading the Najdorf added an unsaved branch to the earlier manual save.
  await page
    .getByRole("button", { name: "Заменить", exact: true })
    .click({ timeout: 5000 });
  await page.waitForSelector("#workspace", { timeout: 5000 });
  await page.click("#new");
  await page.waitForSelector("dialog[open]", { timeout: 5000 });
  await page.keyboard.press("Escape");
  assert.equal((await call("get_position", { analysis: false })).last, "e4");
  for (const width of [1100, 910, 450]) {
    if (tauri) await page.setViewportSize({ width, height: 780 });
    else
      await app.evaluate(
        ({ BrowserWindow }, w) =>
          BrowserWindow.getAllWindows()[0].setSize(w, 780),
        width,
      );
    await page.waitForFunction((w) => window.innerWidth <= w, width, {
      timeout: 4000,
    });
    assert.ok(
      await page.evaluate(
        () =>
          document.querySelector("nav").scrollWidth <= window.innerWidth &&
          ["save", "save-position", "library"].every(
            (id) =>
              document.getElementById(id).getBoundingClientRect().width > 0,
          ),
      ),
    );
  }
  console.log("Desktop, MCP, library, variations and Stockfish OK");
} finally {
  await client.close();
  await app.close();
}
