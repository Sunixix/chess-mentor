import { Chess } from "chess.js";
import { z } from "zod";
import { parseLine } from "./uci.js";
import { createCore } from "./board-core.js";
import { registerTools } from "./mentor-tools.js";

const {
  core: { invoke },
  event: { listen },
} = window.__TAURI__;
async function native(cmd, params) {
  try {
    return await invoke(cmd, params);
  } catch (e) {
    throw Error(String(e));
  }
}
function analyse(fen, depth, signal) {
  const game = new Chess(fen);
  if (game.isGameOver()) return Promise.resolve([]);
  return new Promise((resolve, reject) => {
    const worker = new Worker("/fish.js");
    const lines = [];
    const timer = setTimeout(() => done("Stockfish timeout"), 30000);
    function done(error) {
      clearTimeout(timer);
      worker.terminate();
      signal?.removeEventListener("abort", cancel);
      if (error) reject(Error(error));
      else resolve(lines);
    }
    const cancel = () => done("Cancelled");
    signal?.addEventListener("abort", cancel, { once: true });
    worker.onerror = (e) =>
      done(e.message || "Не удалось запустить Stockfish Lite");
    worker.onmessage = ({ data }) => {
      if (data === "uciok") {
        for (const command of [
          "setoption name MultiPV value 3",
          "position fen " + fen,
          "go depth " + depth,
        ])
          worker.postMessage(command);
      } else if (data.startsWith("bestmove")) done();
      else parseLine(data, fen, game, lines);
    };
    worker.postMessage("uci");
  });
}

async function start() {
  const initial = await native("load_board");
  if (
    localStorage.getItem("games") === null ||
    localStorage.getItem("meter") === null
  ) {
    try {
      const legacy = await native("electron_legacy");
      if (
        legacy?.games &&
        localStorage.getItem("games") === null &&
        Array.isArray(JSON.parse(legacy.games))
      )
        localStorage.setItem("games", legacy.games);
      if (legacy?.meter && localStorage.getItem("meter") === null)
        localStorage.setItem("meter", legacy.meter);
    } catch (error) {
      console.warn("Не удалось перенести старые записи Electron", error);
    }
  }
  const board = createCore(
    initial,
    (state) => native("save_board", { state }),
    analyse,
    () => crypto.randomUUID(),
  );
  // Serialize mutations across UI and MCP. Stockfish searches remain independent.
  let pending = Promise.resolve();
  function write(run) {
    const result = pending.then(run);
    pending = result.catch(() => {});
    return result;
  }
  function request(path, data, signal) {
    const run = () =>
      board.dispatch(path, data ? "POST" : "GET", JSON.stringify(data), signal);
    return path === "/change" ? write(run) : run();
  }
  const tools = new Map();
  registerTools(
    (name, _, schema, fn) =>
      tools.set(name, (args) => fn(z.object(schema).parse(args))),
    request,
  );
  await listen("board-request", async ({ payload: { id, path, data } }) => {
    try {
      let value;
      if (path === "/tool") {
        const tool = tools.get(data.name);
        if (!tool) throw Error("Неизвестный инструмент");
        value = await tool(data.args);
      } else value = await request(path, data ?? undefined);
      await native("answer", { id, result: { value } });
    } catch (error) {
      await native("answer", { id, result: { error: error.message } });
    }
  });
  const active = () => {
    const { start, nodes, path, index, fen } = board.current();
    return { start, nodes, path, index, fen };
  };
  let onAction;
  window.mentor = {
    request,
    onAction: (handler) => {
      onAction = handler;
    },
    list: () => native("list_library"),
    openFolder: (kind) => native("open_folder", { kind }),
    save: (kind, name, version) => {
      if (version !== board.current().version)
        throw Error("Позиция изменилась");
      return native("save_item", { kind, name, item: active() });
    },
    contains: () => native("contains", { item: active() }),
    open: async (kind, id, version) => {
      const item = await native("read_item", { kind, id });
      return write(() => board.restore(item, version));
    },
  };
  let lastAction,
    lastTime = 0;
  async function runAction(action) {
    // A native accelerator can arrive alongside the WebView keydown.
    const now = performance.now();
    if (action === lastAction && now - lastTime < 120) return;
    lastTime = now;
    lastAction = action;
    try {
      if (action === "file-open") {
        const text = await native("file_open");
        if (text) onAction("importFile", text);
      } else if (action === "file-save") {
        const { fen, pgn } = board.current();
        await native("file_save", { fen, pgn });
      } else if (action === "config-json" || action === "config-toml") {
        const config = await native("config", {
          toml: action === "config-toml",
        });
        await navigator.clipboard.writeText(config);
        alert("Настройки MCP скопированы");
      } else if (action === "connect") {
        if (
          confirm(
            "Подключить Chess Mentor к Codex? Текущая настройка chess-mentor будет обновлена.",
          )
        ) {
          await native("connect_codex");
          alert("Подключено. Перезапусти Codex.");
        }
      } else onAction(action);
    } catch (e) {
      alert(e.message);
    }
  }
  await listen("menu-action", ({ payload }) => runAction(payload));
  await import("./app.js");
  document.addEventListener("keydown", (event) => {
    if (
      !event.ctrlKey ||
      event.metaKey ||
      document.querySelector("dialog[open]")
    )
      return;
    const key =
      (event.altKey ? "alt-" : "") +
      (event.shiftKey ? "shift-" : "") +
      event.code;
    const action = {
      KeyN: "new",
      KeyS: "save",
      "alt-KeyS": "save-position",
      KeyL: "library",
      KeyO: "file-open",
      "shift-KeyS": "file-save",
      KeyE: "toggle",
      KeyF: "flip",
      Backspace: "clear",
      "shift-KeyC": "copy",
    }[key];
    if (!action) return;
    event.preventDefault();
    if (!event.repeat) runAction(action);
  });
  await native("ready");
}
start().catch((e) => {
  document.getElementById("status").textContent = e.message;
  console.error(e);
});
