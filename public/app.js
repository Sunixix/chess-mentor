import { scoreText, review } from "./evaluation.js";
import { Chessground } from "/cg/chessground.js";
import { Chess } from "/chess.js";
const $ = (id) => document.getElementById(id);
for (const i of document.querySelectorAll("i"))
  i.style.setProperty("--icon", "url(/icons/" + i.dataset.i + ".svg)");
let state,
  board,
  meter = localStorage.getItem("meter") === "true",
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
  if (window.mentor?.request) return window.mentor.request(path, data, signal);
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
    $("online").textContent = window.mentor?.request
      ? "WebView2"
      : "Локальная доска";
    if (state?.version !== s.version) render(s);
  } catch (e) {
    $("online").textContent = "Нет связи с сервером";
    if (!state) toast(e.message);
  }
}
function oldGames() {
  try {
    const items = JSON.parse(localStorage.getItem("games") || "[]");
    return items.filter((item) => typeof item?.name === "string");
  } catch {
    return [];
  }
}
async function change(type, params = {}) {
  if (busy || !state) return;
  busy = true;
  try {
    if (
      ["import", "restore", "open"].includes(type) &&
      (state.nodes.length > 1 || state.start !== new Chess().fen())
    ) {
      const saved =
        (await window.mentor.contains().catch(() => false)) ||
        oldGames().some(
          (item) =>
            item.start === state.start &&
            item.nodes &&
            JSON.stringify(item.nodes) === JSON.stringify(state.nodes),
        );
      if (
        !saved &&
        !(await modal(
          "Заменить текущую партию?",
          "<p>Несохранённые варианты будут потеряны. Чтобы оставить их, закрой это окно и нажми «Сохранить партию».</p>",
          "Заменить",
        ))
      )
        return;
    }
    const next =
      type === "open"
        ? await window.mentor.open(
            params.entry.kind,
            params.entry.id,
            state.version,
          )
        : await request("/change", { type, ...params, version: state.version });
    render(next);
    return true;
  } catch (e) {
    toast(
      type === "open"
        ? "Не удалось открыть запись. Проверь файл и повтори попытку."
        : e.message,
    );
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
const reviews = new Map();
function render(s) {
  if (
    state?.start !== s.start ||
    state.nodes.length > s.nodes.length ||
    state.nodes.some(
      (node, i) =>
        node && (node[0] !== s.nodes[i][0] || node[1] !== s.nodes[i][1]),
    )
  )
    reviews.clear();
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
  renderOpening(s);
  renderTree(s);
  $("prev").disabled = $("first").disabled = !s.index;
  $("next").disabled = $("last").disabled = s.index === s.moves.length;
  evaluatePosition();
}
function openingTitle(entry) {
  return entry.title ?? entry.name;
}
function renderOpening({ opening, inBook }) {
  const title = opening
    ? openingTitle(opening)
    : inBook
      ? "Продолжения и поиск"
      : "Поиск по справочнику";
  const label = opening?.exact ? "Дебют" : opening ? "Ранее" : "Дебюты";
  $("book-status").textContent =
    label +
    (opening ? " · " + opening.eco : "") +
    (inBook ? "" : " · Вне книги");
  $("book-title").textContent = title;
  $("book").title = title + " — открыть справочник";
}
$("book").onclick = async () => {
  if (!state || busy) return;
  const { version, opening, start } = state;
  const fromStart = start === new Chess().fen();
  let selected,
    sequence = 0;
  const closed = modal(
    "Справочник дебютов",
    `
    <input id="book-query" type="search" maxlength="100" aria-label="Поиск дебютов" placeholder="Например, Найдорф, Queen’s Gambit или D20" autofocus>
    <div id="book-info"></div>
    <div id="book-results"></div>
    <p class="credit">Источник · Lichess chess-openings · CC0</p>`,
  );
  const query = $("book-query"),
    info = $("book-info"),
    results = $("book-results");
  function entry(heading, note, action) {
    const row = button("", () => {
      selected = action;
      dialog.close();
    });
    const label = document.createElement("b"),
      text = document.createElement("span");
    label.textContent = heading;
    text.textContent = note;
    row.append(label, text);
    results.append(row);
  }
  async function load(offset = 0) {
    const token = ++sequence;
    const value = query.value.trim();
    if (!offset) results.replaceChildren();
    info.textContent = "Поиск…";
    try {
      const data = await request(
        "/book",
        value
          ? { view: "search", query: value, limit: 12, offset }
          : { view: "moves", limit: 20, version },
      );
      if (token !== sequence || !dialog.open) return;
      if (value) {
        info.textContent = data.total
          ? "Найдено " +
            data.total +
            " · " +
            (fromStart
              ? "Выбери линию, чтобы добавить её в дерево."
              : "Линия начнётся с исходной расстановки.")
          : "Совпадений нет. Попробуй код ECO или английское название.";
        for (const row of data.results)
          entry(row.eco + " · " + openingTitle(row), row.pgn, {
            type: fromStart ? "bookLine" : "import",
            params: { pgn: row.pgn },
          });
        const next = offset + data.results.length;
        if (next < data.total) {
          const more = button("Показать ещё", () => {
            more.remove();
            load(next);
          });
          results.append(more);
        }
      } else {
        const name = opening
          ? (opening.exact ? "" : "Последний известный дебют · ") +
            opening.eco +
            " · " +
            openingTitle(opening)
          : "";
        info.textContent = [
          name,
          data.total
            ? "Выбери ход, чтобы сыграть его на доске. Выше показаны ходы с большим числом вариантов в справочнике."
            : data.inBook
              ? "В справочнике нет продолжений."
              : "Позиции нет в справочнике. Попробуй поиск по названию.",
        ]
          .filter(Boolean)
          .join("\n");
        for (const row of data.moves) {
          const title = row.name
            ? openingTitle(row)
            : "Продолжение без названия";
          entry(row.move + (row.eco ? " · " + row.eco : ""), title, {
            type: "move",
            params: { move: row.move },
          });
        }
      }
    } catch (e) {
      if (token === sequence) info.textContent = e.message;
    }
  }
  query.oninput = () => load();
  query.onkeydown = (e) => {
    if (e.key === "Enter") e.preventDefault();
  };
  load();
  await closed;
  if (!selected) return;
  if (version !== state.version)
    return toast("Доска изменилась. Открой справочник заново.");
  await change(selected.type, selected.params);
};
function showReview(b, result) {
  if (!result || !b) return;
  b.title = result.text;
  b.dataset.level = result.level;
}
function renderTree(s) {
  const list = $("moves");
  list.replaceChildren();
  if (s.nodes.length === 1)
    list.innerHTML = "<p>Сделай первый ход на доске</p>";
  const children = s.nodes.map(() => []);
  s.nodes.forEach((node, id) => {
    if (node) children[node[0]].push(id);
  });
  const [, color, , , , number] = s.start.split(" ");
  function draw(parent, depth, container) {
    while (children[parent].length) {
      const options = children[parent];
      if (options.length > 1) {
        for (const id of options) {
          const branch = document.createElement("div");
          branch.className = "branch";
          if (s.path[depth] === id) branch.classList.add("selected");
          container.append(branch);
          addMove(id, depth, branch);
          draw(id, depth + 1, branch);
        }
        return;
      }
      parent = options[0];
      addMove(parent, depth++, container);
    }
  }
  function addMove(id, depth, container) {
    const ply = depth + Number(color === "b");
    const onPath = s.path[depth] === id;
    const b = button(s.nodes[id][1], () =>
      onPath ? go(depth + 1) : change("select", { node: id }),
    );
    const prefix = document.createElement("small");
    prefix.textContent = +number + Math.floor(ply / 2) + (ply % 2 ? "…" : ".");
    b.prepend(prefix);
    if (onPath)
      b.className =
        depth + 1 === s.index ? "active" : depth >= s.index ? "future" : "";
    showReview(b, reviews.get(id));
    container.append(b);
  }
  draw(0, 0, list);
  const active = list.querySelector(".active");
  list.scrollTop = active ? active.offsetTop - list.clientHeight / 2 : 0;
}
function displayScore(line) {
  const value = line?.whiteScore ?? 0;
  const percent =
    line?.unit === "mate"
      ? value > 0
        ? 100
        : 0
      : 50 + 49 * Math.tanh(value / 500);
  $("fill").style.height = percent + "%";
  $("score").textContent = line ? scoreText(line) : "…";
  $("score").classList.toggle("black", value < 0);
  $("meter").title = line
    ? "Оценка за белых " + scoreText(line)
    : "Расчёт оценки";
}
$("meter-toggle").onclick = () => {
  meter = !meter;
  localStorage.setItem("meter", String(meter));
  evaluatePosition();
};
function evaluatePosition() {
  clearTimeout(timer);
  analysis?.abort();
  $("toggle").setAttribute("aria-checked", enabled);
  $("meter-toggle").setAttribute("aria-pressed", meter);
  $("meter").hidden = !meter;
  const box = $("lines"),
    verdict = $("review");
  verdict.hidden = true;
  box.textContent = !enabled
    ? "Включи анализ для оценки хода и трёх продолжений."
    : state.over
      ? $("status").textContent
      : "Расчёт вариантов…";
  if (!enabled && !meter) return;
  const s = state;
  const mate = s.over && new Chess(s.fen).isCheckmate();
  const terminal = s.over
    ? {
        unit: mate ? "mate" : "cp",
        whiteScore: mate ? (s.turn === "w" ? -1 : 1) : 0,
      }
    : null;
  displayScore(terminal);
  if (terminal?.unit === "mate") {
    $("score").textContent = "#";
    $("meter").title = $("status").textContent;
  }
  analysis = new AbortController();
  const { signal } = analysis;
  const run = async (previous) =>
    (await request("/analysis", { version: s.version, previous }, signal))
      .lines;
  timer = setTimeout(async () => {
    try {
      const lines = terminal ? [] : await run(false);
      if (signal.aborted) return;
      const current = terminal ?? lines[0];
      if (!current) throw Error("Нет оценки");
      if (!terminal) displayScore(current);
      if (!enabled) return;
      if (!terminal) box.replaceChildren();
      for (const line of lines) {
        const b = button("", () => change("move", { move: line.moves[0] }));
        const score = document.createElement("em"),
          moves = document.createElement("span");
        score.textContent = scoreText(line);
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
      if (!s.before) return;
      verdict.hidden = false;
      verdict.dataset.level = "";
      verdict.textContent = "Проверка хода " + s.last + "…";
      const [prior] = await run(true);
      if (signal.aborted) return;
      if (!prior) {
        verdict.hidden = true;
        return;
      }
      const result = review(prior, current, s.last, s.turn);
      reviews.set(s.path[s.index - 1], result);
      showReview($("moves").querySelector(".active"), result);
      verdict.textContent = s.last + " · " + result.text;
      verdict.dataset.level = result.level;
      verdict.title =
        "До хода " +
        scoreText(prior) +
        " → " +
        (terminal ? $("status").textContent : scoreText(current)) +
        ". Потеря в пешках по оценке Stockfish.";
    } catch (e) {
      if (!signal.aborted) {
        if (!verdict.hidden) verdict.textContent = e.message;
        else {
          box.textContent = e.message;
          $("score").textContent = "?";
        }
      }
    }
  }, 250);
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
$("flip").onclick = () => {
  board.toggleOrientation();
  $("meter").classList.toggle("flipped");
};
$("clear").onclick = () => change("mark", { marks: [] });
$("new").onclick = () => change("import");
let category = "games",
  collection,
  loadId = 0;
async function saveItem(kind) {
  if (!state || busy) return;
  const game = kind === "games";
  const version = state.version;
  const confirmed = await modal(
    game ? "Сохранить партию" : "Сохранить позицию",
    "<p>" +
      (game
        ? "Все ветки и выбранный ход попадут в «Мои партии»."
        : "В «Позициях» сохранится текущая позиция в формате FEN без истории ходов.") +
      '</p><input required maxlength="100" pattern=".*\\S.*" aria-label="Название" placeholder="Название" autofocus>',
    "Сохранить",
  );
  if (!confirmed) return;
  try {
    const { name } = await window.mentor.save(
      kind,
      $("body").querySelector("input").value,
      version,
    );
    category = kind;
    toast((game ? "Партия сохранена" : "Позиция сохранена") + " · " + name);
  } catch (e) {
    toast(
      e.message.includes("Позиция изменилась")
        ? "Позиция изменилась. Повтори сохранение."
        : "Не удалось сохранить. Проверь доступ к папке.",
    );
  }
}
$("save").onclick = () => saveItem("games");
$("save-position").onclick = () => saveItem("positions");
function showCollection(open) {
  $("workspace").hidden = $("actions").hidden = open;
  $("collection").hidden = !open;
  $("home").setAttribute("aria-current", open ? "false" : "page");
  $("library").setAttribute("aria-current", open ? "page" : "false");
  if (!open) {
    loadId++;
    board?.redrawAll();
    if (state) renderTree(state);
  }
}
$("home").onclick = () => showCollection(false);
function renderEntries() {
  const panel = $("entries");
  panel.replaceChildren();
  if (!collection) return;
  const query = $("query").value.trim().toLowerCase();
  for (const key of ["games", "positions", "legacy"]) {
    $(key).setAttribute("aria-pressed", category === key);
    $(key).textContent =
      { games: "Мои партии", positions: "Позиции", legacy: "Автокопии" }[key] +
      " · " +
      collection[key].length;
  }
  $("folder").hidden = category === "legacy";
  $("legacy").hidden = !collection.legacy.length;
  for (const entry of collection[category]) {
    if (!entry.name.toLowerCase().includes(query)) continue;
    const row = button("", async () => {
      const ok = entry.id
        ? await change("open", { entry })
        : await change("restore", { item: entry.item });
      if (ok) showCollection(false);
    });
    const name = document.createElement("b"),
      detail = document.createElement("small");
    name.textContent = entry.name;
    detail.textContent = entry.date
      ? new Date(entry.date).toLocaleString("ru", {
          dateStyle: "medium",
          timeStyle: "short",
        })
      : "Из прежней версии";
    row.append(name, detail);
    panel.append(row);
  }
  if (!panel.children.length) {
    const p = document.createElement("p");
    p.textContent = query
      ? "По этому запросу ничего не найдено."
      : category === "games"
        ? "Пока нет партий. На доске нажми «Сохранить партию»."
        : "Пока нет позиций. На доске нажми «Сохранить позицию».";
    panel.append(p);
  }
}
for (const key of ["games", "positions", "legacy"])
  $(key).onclick = () => {
    category = key;
    $("query").value = "";
    renderEntries();
  };
$("query").oninput = renderEntries;
$("folder").onclick = async () => {
  try {
    await window.mentor.openFolder(category);
  } catch {
    toast("Не удалось открыть папку");
  }
};
$("library").onclick = async () => {
  const id = ++loadId;
  showCollection(true);
  collection = null;
  $("entries").textContent = "Загрузка…";
  $("query").value = "";
  try {
    const data = await window.mentor.list();
    if (id !== loadId) return;
    data.legacy = [];
    for (const item of oldGames()) {
      const key =
        !item.nodes && item.name.startsWith("Авто · ") ? "legacy" : "games";
      data[key].push({ item, name: item.name });
    }
    collection = data;
    renderEntries();
  } catch {
    $("entries").textContent =
      "Не удалось прочитать библиотеку. Проверь доступ к папке.";
  }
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
$("copy").onclick = () =>
  copy(
    (state.last ? "Последний ход: " + state.last + "\n" : "") +
      "FEN: " +
      state.fen,
  );
$("output").onclick = () => {
  modal(
    "Экспорт текущей позиции",
    "<p>FEN</p><input readonly><p>PGN до выбранного хода</p><textarea readonly></textarea>",
  );
  $("body").querySelector("input").value = state.fen;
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
  if (dialog.open) return;
  if (!$("collection").hidden) {
    if (e.key === "Escape") showCollection(false);
    return;
  }
  if (!state || e.ctrlKey || e.metaKey) return;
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
  if (!$("collection").hidden && action !== "library") showCollection(false);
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
