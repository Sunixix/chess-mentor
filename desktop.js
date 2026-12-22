import { app, BrowserWindow, Menu, dialog, clipboard } from "electron";
import { join } from "node:path";
import { readFile, writeFile, stat } from "node:fs/promises";
import { once } from "node:events";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
app.setName("Chess Mentor");
const port = "37842",
  base = "http://127.0.0.1:" + port;
const root = app.getAppPath();
const env = { ELECTRON_RUN_AS_NODE: "1", CHESS_PORT: port };
const bridge = join(root, "mcp.js");
const config = { command: process.execPath, args: [bridge], env };
let win;
const notify = (message, detail = "") =>
  dialog.showMessageBox(win, { message, detail });
async function connect() {
  const { response } = await dialog.showMessageBox(win, {
    message: "Подключить эту доску к Codex?",
    detail:
      "Настройка chess-mentor в Codex будет указывать на это приложение. Для работы открой доску и перезапусти Codex.",
    buttons: ["Подключить", "Отмена"],
    cancelId: 1,
  });
  if (response !== 0) return;
  try {
    await promisify(execFile)(
      "codex",
      [
        "mcp",
        "add",
        "chess-mentor",
        "--env",
        "ELECTRON_RUN_AS_NODE=1",
        "--env",
        "CHESS_PORT=" + port,
        "--",
        process.execPath,
        bridge,
      ],
      { windowsHide: true, timeout: 15000 },
    );
    await notify(
      "Сервер chess-mentor зарегистрирован",
      "Перезапусти Codex и спроси про последний ход.",
    );
  } catch (e) {
    await notify(
      "Не удалось запустить Codex CLI",
      e.message +
        "\nВ меню Codex можно скопировать настройки MCP для ручного подключения.",
    );
  }
}
function copyConfig() {
  const q = JSON.stringify;
  clipboard.writeText(
    [
      "[mcp_servers.chess-mentor]",
      "command = " + q(config.command),
      "args = " + q(config.args),
      'env = { ELECTRON_RUN_AS_NODE = "1", CHESS_PORT = "' + port + '" }',
    ].join("\n"),
  );
  notify(
    "Настройки MCP скопированы",
    "Вставь блок в config.toml Codex. Если раздел chess-mentor уже есть, замени его. Перезапусти Codex.",
  );
}
async function fileAction(save) {
  const filters = [
    { name: "Шахматная партия", extensions: ["pgn"] },
    { name: "Позиция", extensions: ["fen"] },
  ];
  try {
    if (save) {
      const { filePath } = await dialog.showSaveDialog(win, {
        filters,
        defaultPath: "Chess Mentor.pgn",
      });
      if (!filePath) return;
      const s = await (await fetch(base + "/state")).json();
      await writeFile(
        filePath,
        /\.fen$/i.test(filePath) ? s.fen : s.pgn,
        "utf8",
      );
    } else {
      const { filePaths } = await dialog.showOpenDialog(win, {
        filters,
        properties: ["openFile"],
      });
      if (!filePaths.length) return;
      if ((await stat(filePaths[0])).size > 180000)
        throw Error("Выбери файл с одной партией до 180 КБ");
      const text = (await readFile(filePaths[0], "utf8")).trim();
      if (!text) throw Error("Файл пуст");
      win.webContents.send("board-action", "importFile", text);
    }
  } catch (e) {
    notify("Не удалось обработать файл", e.message);
  }
}
const action = (label, accelerator, id) => ({
  label,
  accelerator,
  click: () => win.webContents.send("board-action", id),
});
function menu() {
  Menu.setApplicationMenu(
    Menu.buildFromTemplate([
      ...(process.platform === "darwin" ? [{ role: "appMenu" }] : []),
      {
        label: "Партия",
        submenu: [
          action("Новая партия", "CmdOrCtrl+N", "new"),
          {
            label: "Открыть PGN или FEN…",
            accelerator: "CmdOrCtrl+O",
            click: () => fileAction(false),
          },
          {
            label: "Сохранить как…",
            accelerator: "CmdOrCtrl+Shift+S",
            click: () => fileAction(true),
          },
          action("Сохранить вариант", "CmdOrCtrl+S", "save"),
          action("Мои партии", "CmdOrCtrl+L", "library"),
          { type: "separator" },
          { label: "Выйти", role: "quit" },
        ],
      },
      {
        label: "Правка",
        submenu: [
          { role: "undo" },
          { role: "redo" },
          { type: "separator" },
          { role: "cut" },
          { role: "copy" },
          { role: "paste" },
          { role: "selectAll" },
        ],
      },
      {
        label: "Доска",
        submenu: [
          action("Перевернуть", "CmdOrCtrl+F", "flip"),
          action("Анализ Stockfish", "CmdOrCtrl+E", "toggle"),
          action("Убрать стрелки", "CmdOrCtrl+Backspace", "clear"),
          {
            label: "Поверх других окон",
            type: "checkbox",
            click: (item) => win.setAlwaysOnTop(item.checked),
          },
          { label: "Полный экран", role: "togglefullscreen" },
        ],
      },
      {
        label: "Codex",
        submenu: [
          { label: "Подключить MCP…", click: connect },
          { label: "Скопировать настройки MCP", click: copyConfig },
          action("Скопировать позицию", "CmdOrCtrl+Shift+C", "copy"),
        ],
      },
    ]),
  );
}
async function start() {
  await app.whenReady();
  process.env.CHESS_PORT = port;
  process.env.CHESS_DATA = join(app.getPath("userData"), "board");
  const { server } = await import("./server.js");
  if (!server.listening) await once(server, "listening");
  win = new BrowserWindow({
    width: 1250,
    height: 910,
    minWidth: 450,
    minHeight: 560,
    backgroundColor: "#111516",
    icon: join(root, "icon.png"),
    show: false,
    webPreferences: {
      preload: join(root, "preload.cjs"),
      sandbox: true,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });
  win.webContents.on("will-navigate", (e) => e.preventDefault());
  win.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  menu();
  await win.loadURL(base);
  win.show();
}
if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on("second-instance", () => {
    if (win) {
      win.restore();
      win.focus();
    }
  });
  app.on("window-all-closed", () => app.quit());
  start().catch((e) => {
    dialog.showErrorBox("Chess Mentor", e.message);
    app.quit();
  });
}
