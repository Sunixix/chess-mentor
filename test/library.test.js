import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createLibrary } from "../library.js";
import { createBoard } from "../server.js";

test("Manual saves survive restart and restore games separately from positions", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "mentor-library-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const board = createBoard(join(dir, "board"));
  const root = join(dir, "library");
  const library = createLibrary(root);
  const s = board.restore(
    {
      start: board.current().start,
      nodes: [null, [0, "e4"], [1, "c5"], [1, "e5"]],
      path: [1, 2],
      index: 1,
    },
    board.current().version,
  );
  assert.deepEqual(await library.files("games"), []);
  await library.save("positions", "Центр", s);
  assert.equal(await library.contains(s), false);
  for (let i = 0; i < 2; i++) await library.save("games", "Разбор", s);
  const again = createLibrary(root);
  const games = await again.files("games");
  assert.equal(games.length, 2);
  assert.notEqual(games[0].id, games[1].id);
  assert.equal(games[0].name, "Разбор");
  assert.ok(await again.contains(s));
  const [pos] = await again.files("positions");
  const restored = board.restore(await again.read(pos.kind, pos.id), s.version);
  assert.equal(restored.fen, s.fen);
  assert.deepEqual(restored.moves, []);
  const game = await again.read(games[0].kind, games[0].id);
  assert.throws(() => board.restore(game, s.version));
  const next = board.restore(game, restored.version);
  assert.deepEqual(next.nodes, s.nodes);
  assert.deepEqual(next.path, s.path);
  assert.equal(next.index, s.index);
  await assert.rejects(again.read("games", "../board/board.json"));
  await assert.rejects(again.save("../board", "test", s));
});
