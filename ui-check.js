import { chromium } from "playwright-core";
import { spawn } from "node:child_process";
import { once } from "node:events";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
const dir = mkdtempSync(join(tmpdir(), "chess-ui-"));
const proc = spawn(process.execPath, ["server.js"], {
  env: { ...process.env, CHESS_PORT: "37848", CHESS_DATA: dir },
});
let browser;
try {
  await once(proc.stdout, "data");
  browser = await chromium.launch({
    channel: process.env.BROWSER_CHANNEL || "msedge",
  });
  const page = await browser.newPage({
    viewport: { width: 1280, height: 860 },
  });
  page.setDefaultTimeout(4500);
  page.on("pageerror", (e) => console.error(e.message));
  page.on("response", (r) => {
    if (r.status() >= 400) console.error(r.status(), r.url());
  });
  await page.goto("http://127.0.0.1:37848");
  await page.waitForSelector("cg-board");
  const box = await page.locator("cg-board").boundingBox();
  for (const move of ["d2d4", "d7d5", "c2c4", "d5c4", "e2e4"]) {
    for (const square of [move.slice(0, 2), move.slice(2)])
      await page.mouse.click(
        box.x + ((square.charCodeAt(0) - 96.5) * box.width) / 8,
        box.y + ((8.5 - square[1]) * box.height) / 8,
      );
    await page.waitForTimeout(240);
  }
  assert.equal(await page.locator(".active").innerText(), "e4");
  await page.click("#toggle");
  await page.waitForSelector("#lines button");
  await page.screenshot({ path: "desktop.png" });
  await page.keyboard.press("ArrowLeft");
  await page.waitForSelector(".future");
  await page.click("#flip");
  await page.click("#input");
  await page.fill("textarea", "1. d4 d5 2. c4 dxc4 3. Nc3");
  await page.click("#ok");
  await page.locator(".active", { hasText: "Nc3" }).waitFor();
  await page.reload();
  await page.locator(".active", { hasText: "Nc3" }).waitFor();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(300);
  await page.screenshot({ path: "mobile.png", fullPage: true });
  assert.ok(await page.evaluate(() => document.body.scrollWidth <= innerWidth));
  console.log("UI OK");
} finally {
  await browser?.close();
  proc.kill();
  rmSync(dir, { recursive: true, force: true });
}
