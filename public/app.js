import { Chessground } from "/cg/chessground.js";
import { Chess } from "/chess.js";
const $ = (id) => document.getElementById(id);
for (const i of document.querySelectorAll("i"))
  i.style.setProperty("--icon", "url(/icons/" + i.dataset.i + ".svg)");
let state,
  board,
  enabled = false,
  busy = false,
  analysis,
  timer,
  toastTimer;
const dialog = document.querySelector("dialog");
function toast(msg) {
  $("toast").textContent = msg;
  $("toast").hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => ($("toast").hidden = true), 3000);
}
function button(text, fn) {
  const el = document.createElement("button");
  el.type = "button";
  el.textContent = text;
  el.onclick = fn;
  return el;
}
function modal(title, html, ok) {
  $("title").textContent = title;
  $("body").innerHTML = html;
  $("ok").hidden = !ok;
  $("ok").textContent = ok || "";
  dialog.returnValue = "";
  dialog.showModal();
  return new Promise(
    (resolve) => (dialog.onclose = () => resolve(dialog.returnValue === "ok")),
  );
}
async function request(path, data, signal) {
  const res = await fetch(path, {
    signal,
    ...(data
      ? {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(data),
        }
      : {}),
  });
  const body = await res.json();
  if (!res.ok) throw Error(body.error);
  return body;
}
async function sync() {
  if (busy) return;
  const old = state;
  try {
    const s = await request("/state");
    if (busy || old !== state) return;
    $("online").textContent = "Локальная доска";
    if (state?.version !== s.version) render(s);
  } catch (e) {
    $("online").textContent = "Нет связи с сервером";
    if (!state) toast(e.message);
  }
}
const library = () => JSON.parse(localStorage.getItem("games") || "[]");
function store(name) {
  const games = library();
  games.unshift({
    name,
    start: state.start,
    moves: state.moves,
    index: state.index,
  });
  localStorage.setItem("games", JSON.stringify(games));
}
async function change(type, params = {}) {
  if (busy || !state) return;
  busy = true;
  try {
    if (
      state.moves.length &&
      (type === "import" ||
        (type === "move" && state.index < state.moves.length))
    ) {
      store(
        "Авто · " +
          state.moves.slice(-4).join(" ") +
          " · " +
          new Date().toLocaleString("ru"),
      );
    }
    render(
      await request("/change", { type, ...params, version: state.version }),
    );
  } catch (e) {
    toast(e.message);
    render(state);
  } finally {
    busy = false;
  }
}
async function play(from, to) {
  const game = new Chess(state.fen);
  let promotion;
  if (game.get(from)?.type === "p" && ["1", "8"].includes(to[1])) {
    const v = state.version;
    await new Promise((resolve) => {
      modal("Превращение пешки", "").then(resolve);
      for (const [p, label] of Object.entries({
        q: "Ферзь",
        r: "Ладья",
        b: "Слон",
        n: "Конь",
      }))
        $("body").append(
          button(label, () => {
            promotion = p;
            dialog.close();
          }),
        );
    });
    if (!promotion || v !== state.version) return render(state);
  }
  change("move", { move: { from, to, promotion } });
}
function render(s) {
  state = s;
  const game = new Chess(s.fen),
    last = s.before ? new Chess(s.before).move(s.last) : null;
  const turn = game.turn() === "w" ? "white" : "black",
    dests = new Map();
  if (!s.over)
    for (const m of game.moves({ verbose: true })) {
      if (!dests.has(m.from)) dests.set(m.from, []);
      dests.get(m.from).push(m.to);
    }
  const config = {
    fen: s.fen,
    turnColor: turn,
    lastMove: last ? [last.from, last.to] : undefined,
    check: game.inCheck(),
    movable: {
      free: false,
      color: turn,
      dests,
      rookCastle: false,
      events: { after: play },
    },
    premovable: { enabled: false },
    drawable: { autoShapes: s.marks },
    animation: { duration: 160 },
  };
  if (board) board.set(config);
  else board = Chessground($("board"), config);
  $("status").style.setProperty("--turn", turn === "white" ? "white" : "black");
  $("status").textContent = s.over
    ? game.isCheckmate()
      ? "Мат · победа " + (turn === "white" ? "чёрных" : "белых")
      : game.isStalemate()
        ? "Пат"
        : "Ничья"
    : (turn === "white" ? "Ход белых" : "Ход чёрных") +
      (game.inCheck() ? " · Шах" : "");
  const list = $("moves");
  list.replaceChildren();
  if (!s.moves.length) list.innerHTML = "<p>Сделай первый ход на доске</p>";
  const offset = s.start.split(" ")[1] === "b" ? 1 : 0;
  let row;
  s.moves.forEach((move, i) => {
    if (!row || (i + offset) % 2 === 0) {
      row = document.createElement("div");
      row.append(
        Number(s.start.split(" ")[5]) + Math.floor((i + offset) / 2) + ".",
      );
      if (i === 0 && offset) row.append(document.createElement("span"));
      list.append(row);
    }
    const b = button(move, () => go(i + 1));
    b.className = i + 1 === s.index ? "active" : i >= s.index ? "future" : "";
    row.append(b);
  });
  const active = list.querySelector(".active");
  list.scrollTop = active
    ? active.offsetTop - list.offsetTop - list.clientHeight / 2
    : 0;
  $("prev").disabled = $("first").disabled = !s.index;
  $("next").disabled = $("last").disabled = s.index === s.moves.length;
  evaluatePosition();
}
function evaluatePosition() {
  clearTimeout(timer);
  analysis?.abort();
  $("toggle").setAttribute("aria-checked", enabled);
  const box = $("lines");
  if (!enabled) {
    box.textContent = "Включи анализ, чтобы увидеть оценку и три продолжения.";
    return;
  }
  if (state.over) {
    box.textContent = $("status").textContent;
    return;
  }
  box.textContent = "Расчёт вариантов…";
  analysis = new AbortController();
  const { signal } = analysis;
  timer = setTimeout(async () => {
    try {
      const { lines } = await request(
        "/analysis",
        { version: state.version },
        signal,
      );
      if (signal.aborted) return;
      box.replaceChildren();
      for (const line of lines) {
        const b = button("", () => change("move", { move: line.moves[0] }));
        const score = document.createElement("em"),
          moves = document.createElement("span");
        score.textContent =
          (line.whiteScore > 0 ? "+" : "") +
          (line.unit === "cp"
            ? (line.whiteScore / 100).toFixed(2)
            : "#" + line.whiteScore);
        moves.textContent = line.moves.join(" ");
        b.title =
          "Сыграть " +
          line.moves[0] +
          " · Глубина " +
          line.depth +
          " · " +
          moves.textContent;
        b.append(score, moves);
        box.append(b);
      }
    } catch (e) {
      if (!signal.aborted) box.textContent = e.message;
    }
  }, 350);
}
function go(index) {
  if (index >= 0 && index <= state.moves.length && index !== state.index)
    change("go", { index });
}
$("prev").onclick = () => go(state.index - 1);
$("next").onclick = () => go(state.index + 1);
$("first").onclick = () => go(0);
$("last").onclick = () => go(state.moves.length);
$("toggle").onclick = () => {
  enabled = !enabled;
  evaluatePosition();
};
$("flip").onclick = () => board.toggleOrientation();
$("clear").onclick = () => change("mark", { marks: [] });
$("new").onclick = () => change("import");
$("save").onclick = async () => {
  if (
    await modal(
      "Сохранить вариант",
      '<input required maxlength="100" placeholder="Название варианта" autofocus>',
      "Сохранить",
    )
  ) {
    store(document.querySelector("input").value);
    toast("Вариант сохранён");
  }
};
$("library").onclick = () => {
  modal(
    "Мои партии",
    "<p>Локальные варианты. При разветвлении предыдущая линия сохраняется автоматически.</p>",
  );
  for (const item of library())
    $("body").append(
      button(item.name, async () => {
        const game = new Chess(item.start);
        for (const move of item.moves) game.move(move);
        dialog.close();
        await change("import", { pgn: game.pgn() });
        if (state.index !== item.index) go(item.index);
      }),
    );
};
$("input").onclick = async () => {
  if (
    await modal(
      "Импорт",
      '<textarea required placeholder="Вставь FEN или PGN" autofocus></textarea>',
      "Открыть",
    )
  ) {
    const value = document.querySelector("textarea").value.trim();
    if (!value) return;
    change(
      "import",
      value.split(/\s/)[0].split("/").length === 8
        ? { fen: value }
        : { pgn: value },
    );
  }
};
async function copy(text) {
  try {
    await navigator.clipboard.writeText(text);
    toast("Скопировано");
  } catch {
    toast("Браузер запретил копирование");
  }
}
$("copy").onclick = () => copy(state.pgn + "\nFEN: " + state.fen);
$("output").onclick = () => {
  modal(
    "Экспорт текущей позиции",
    "<p>FEN</p><input readonly><p>PGN до выбранного хода</p><textarea readonly></textarea>",
  );
  document.querySelector("input").value = state.fen;
  document.querySelector("textarea").value = state.pgn;
  $("body").append(
    button("Скопировать FEN", () => copy(state.fen)),
    button("Скачать PGN", () => {
      const link = document.createElement("a");
      link.href = URL.createObjectURL(
        new Blob([state.pgn], { type: "application/x-chess-pgn" }),
      );
      link.download = "chess-mentor.pgn";
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 2000);
    }),
  );
};
document.addEventListener("keydown", (e) => {
  if (dialog.open || !state || e.ctrlKey || e.metaKey) return;
  const id = {
    ArrowLeft: "prev",
    ArrowRight: "next",
    Home: "first",
    End: "last",
    KeyF: "flip",
  }[e.code];
  if (id) {
    e.preventDefault();
    $(id).click();
  }
});
window.mentor?.onAction((action, text) => {
  if (dialog.open || busy || !state) return toast("Заверши текущее действие");
  if (action === "importFile") {
    change(
      "import",
      text.split(/\s/)[0].split("/").length === 8
        ? { fen: text }
        : { pgn: text },
    );
  } else $(action)?.click();
});
sync();
setInterval(sync, 1000);
