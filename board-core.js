import { Chess } from "chess.js";
import { identify, bookMoves, searchOpenings } from "./openings.js";
export function createCore(initial, persist, analyse, randomUUID) {
  let state = initial ?? {
    start: new Chess().fen(),
    moves: [],
    index: 0,
    version: randomUUID(),
    marks: [],
  };
  // Node 0 is the starting position. Each subsequent node stores [parent, SAN].
  const linear = (moves) => [null, ...moves.map((san, i) => [i, san])];
  state.nodes ??= linear(state.moves);
  state.path ??= state.moves.map((_, i) => i + 1);
  function replay(s) {
    const game = new Chess(s.start);
    for (const san of s.moves.slice(0, s.index)) game.move(san);
    return game;
  }
  let cached;
  function snapshot(s) {
    if (cached?.version === s.version) return cached;
    const game = replay(s),
      hist = game.history({ verbose: true });
    return (cached = {
      ...s,
      ...identify(s.start, hist),
      fen: game.fen(),
      last: hist.at(-1)?.san,
      before: hist.at(-1)?.before,
      pgn: game.pgn(),
      turn: game.turn(),
      over: game.isGameOver(),
    });
  }
  function save(next) {
    const s = { ...next, version: randomUUID() };
    const pending = persist(s);
    if (pending)
      return pending.then(() => {
        state = s;
      });
    state = s;
  }
  function selectPath(nodes, id) {
    if (!Number.isInteger(id) || id <= 0 || id >= nodes.length)
      throw Error("Нет такого хода");
    const path = [];
    for (let it = id; it; it = nodes[it][0]) path.push(it);
    path.reverse();
    // Prefer the first continuation when entering a different branch.
    for (let i = id + 1; i < nodes.length; i++)
      if (nodes[i][0] === path.at(-1)) path.push(i);
    return path;
  }
  function change(b) {
    if (b.version !== state.version)
      throw Error("Позиция уже изменилась. Повтори ход.");
    const game = replay(state);
    let { start, moves, index, nodes, path } = state,
      marks = [];
    switch (b.type) {
      case "move": {
        if (game.isGameOver()) throw Error("Партия завершена");
        const san = game.move(b.move).san;
        if (moves[index] !== san) {
          const parent = path[index - 1] ?? 0;
          let id = nodes.findIndex((n) => n && n[0] === parent && n[1] === san);
          if (id < 0) {
            id = nodes.length;
            nodes = [...nodes, [parent, san]];
          }
          path = selectPath(nodes, id);
        }
        index++;
        break;
      }
      case "bookLine": {
        if (start !== new Chess().fen())
          throw Error("Для этой линии нужна начальная позиция");
        const line = new Chess();
        line.loadPgn(b.pgn);
        if (line.history({ verbose: true })[0]?.before !== start)
          throw Error("Неверная начальная позиция");
        nodes = nodes.slice();
        let parent = 0;
        index = 0;
        for (const san of line.history()) {
          const id = nodes.findIndex(
            (n) => n && n[0] === parent && n[1] === san,
          );
          if (id < 0) nodes.push([parent, san]);
          parent = id < 0 ? nodes.length - 1 : id;
          index++;
        }
        path = selectPath(nodes, parent);
        break;
      }
      case "select":
        path = selectPath(nodes, b.node);
        index = path.indexOf(b.node) + 1;
        break;
      case "go":
        if (!Number.isInteger(b.index) || b.index < 0 || b.index > moves.length)
          throw Error("Нет такого хода");
        index = b.index;
        break;
      case "import": {
        const g = new Chess();
        if (b.fen) g.load(b.fen);
        if (b.pgn) g.loadPgn(b.pgn);
        moves = g.history();
        index = moves.length;
        start = g.history({ verbose: true })[0]?.before || g.fen();
        nodes = linear(moves);
        path = moves.map((_, i) => i + 1);
        break;
      }
      case "restore": {
        const item = b.item;
        if (typeof item?.start !== "string" || !item.start.trim())
          throw Error("Нет исходной позиции");
        start = new Chess(item.start).fen();
        nodes = item.nodes ?? linear(item.moves);
        path = item.path ?? item.moves.map((_, i) => i + 1);
        index = item.index;
        if (
          !Array.isArray(nodes) ||
          nodes[0] !== null ||
          !Array.isArray(path) ||
          !Number.isInteger(index) ||
          index < 0 ||
          index > path.length
        )
          throw Error("Повреждённая партия");
        const positions = [start];
        for (const [parent, san] of nodes.slice(1)) {
          if (!Number.isInteger(parent) || !positions[parent])
            throw Error("Нет родительской позиции");
          const g = new Chess(positions[parent]);
          if (typeof san !== "string" || g.move(san).san !== san)
            throw Error("Ошибка хода");
          positions.push(g.fen());
        }
        if (
          path.some(
            (id, i) =>
              !Number.isInteger(id) || nodes[id]?.[0] !== (path[i - 1] ?? 0),
          )
        )
          throw Error("Повреждённый вариант");
        break;
      }
      case "mark":
        marks = b.marks.map(({ orig, dest, brush }) => {
          if (
            !/^[a-h][1-8]$/.test(orig) ||
            (dest && !/^[a-h][1-8]$/.test(dest)) ||
            !["green", "red", "blue", "yellow"].includes(brush)
          )
            throw Error("Некорректная стрелка");
          return { orig, dest, brush };
        });
        break;
      default:
        throw Error("Неизвестная команда");
    }
    moves = path.map((id) => nodes[id][1]);
    return save({ start, moves, index, marks, nodes, path });
  }

  const scores = new Map();
  const commands = ["/state", "/analysis", "/change", "/book"];
  async function dispatch(path, method, raw, signal) {
    if (path === "/state" && method === "GET") return snapshot(state);
    if (method !== "POST" || !["/analysis", "/change", "/book"].includes(path))
      throw Error("Нет такой команды");
    if (raw.length > 200000) throw Error("Слишком большой файл");
    const b = JSON.parse(raw);
    if (path === "/change") {
      await change(b);
      return snapshot(state);
    }
    if (path === "/book") {
      if (b.view === "search") return searchOpenings(b);
      const version = state.version;
      if (b.version !== undefined && b.version !== version)
        throw Error("Позиция изменилась");
      const game = replay(state);
      if (b.view === "opening")
        return {
          version,
          ...identify(state.start, game.history({ verbose: true }), true),
        };
      if (b.view !== "moves") throw Error("Нет такого запроса к справочнику");
      const line = b.line ?? [];
      if (!Array.isArray(line) || line.length > 8)
        throw Error("Не больше восьми полуходов");
      for (const move of line) {
        if (game.isGameOver() || typeof move !== "string" || move.length > 12)
          throw Error("Недопустимый ход");
        game.move(move);
      }
      return { version, ...bookMoves(game, b.limit) };
    }
    const current = snapshot(state);
    if (b.version !== state.version) throw Error("Позиция изменилась");
    const fen = (b.previous && current.before) || current.fen;
    if (signal?.aborted) throw Error("Cancelled");
    const depth = b.deep ? 17 : 13;
    const key = depth + ":" + fen;
    if (!scores.has(key)) {
      const lines = await analyse(fen, depth, signal);
      if (scores.size >= 256) scores.delete(scores.keys().next().value);
      scores.set(key, lines);
      return { fen, lines };
    }
    return { fen, lines: scores.get(key) };
  }

  return {
    commands,
    dispatch,
    current: () => snapshot(state),
    restore(item, version) {
      const pending = change({ type: "restore", item, version });
      return pending ? pending.then(() => snapshot(state)) : snapshot(state);
    },
  };
}
