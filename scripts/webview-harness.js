import { chromium } from "playwright-core";
import { spawn } from "node:child_process";
import { join } from "node:path";
import { createServer } from "node:net";
import { setTimeout as delay } from "node:timers/promises";
async function availablePort() {
  const server = createServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return port;
}
export async function testWebview(bundle, profile) {
  const port = await availablePort();
  const debug = await availablePort();
  const child = spawn(join(bundle, "chess-mentor.exe"), [], {
    windowsHide: true,
    env: {
      ...process.env,
      CHESS_MENTOR_PROFILE: profile,
      CHESS_PORT: String(port),
      WEBVIEW2_USER_DATA_FOLDER: join(profile, "webview"),
      WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS: "--remote-debugging-port=" + debug,
    },
  });
  let browser;
  async function close() {
    await browser?.close().catch(() => {});
    if (child.exitCode === null) child.kill();
  }
  try {
    for (let i = 0; i < 120; i++) {
      if (child.exitCode !== null)
        throw Error("WebView exit " + child.exitCode);
      try {
        if (!browser)
          browser = await chromium.connectOverCDP("http://127.0.0.1:" + debug, {
            timeout: 1000,
          });
        const page = browser
          .contexts()[0]
          ?.pages()
          .find((p) => p.url().startsWith("https://tauri.localhost"));
        if (page) {
          page.on("console", (m) => {
            if (m.type() === "error") console.error(m.text().slice(0, 350));
          });
          page.setDefaultTimeout(7500);
          return { port, firstWindow: async () => page, close };
        }
      } catch {}
      await delay(150);
    }
    throw Error(
      "No WebView2 test page " +
        browser
          ?.contexts()[0]
          ?.pages()
          .map((p) => p.url()),
    );
  } catch (e) {
    await close();
    throw e;
  }
}
