import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";

export function createLibrary(root) {
  function folder(kind) {
    if (kind !== "games" && kind !== "positions")
      throw Error("Нет такого раздела");
    return join(root, kind);
  }
  async function files(kind) {
    const dir = folder(kind);
    await mkdir(dir, { recursive: true });
    const ext = kind === "games" ? ".json" : ".fen";
    return (await readdir(dir, { withFileTypes: true }))
      .filter(
        (f) =>
          f.isFile() &&
          f.name.endsWith(ext) &&
          /^\d{13}-[0-9a-f]{8} .+/.test(f.name),
      )
      .map((f) => ({
        kind,
        id: f.name,
        date: Number(f.name.slice(0, 13)),
        name: f.name.slice(23, -ext.length),
      }))
      .sort((a, b) => b.date - a.date);
  }
  async function save(kind, name, state) {
    if (typeof name !== "string" || !name.trim() || name.length > 100)
      throw Error("Введи название");
    const dir = folder(kind);
    await mkdir(dir, { recursive: true });
    const safe = name.trim().replace(/[<>:"/\\|?*\x00-\x1f]/g, "_");
    const stem = Date.now() + "-" + randomUUID().slice(0, 8) + " " + safe;
    const { start, nodes, path, index, fen } = state;
    const game = kind === "games";
    await writeFile(
      join(dir, stem + (game ? ".json" : ".fen")),
      game ? JSON.stringify({ start, nodes, path, index }) : fen,
      { flag: "wx" },
    );
    return { name: safe };
  }
  async function read(kind, id) {
    if (!(await files(kind)).some((entry) => entry.id === id))
      throw Error("Файл отсутствует в библиотеке");
    const text = await readFile(join(folder(kind), id), "utf8");
    if (kind === "games") return JSON.parse(text);
    return { start: text.trim(), nodes: [null], path: [], index: 0 };
  }
  async function contains(state) {
    const kinds = state.nodes.length === 1 ? ["positions", "games"] : ["games"];
    const tree = JSON.stringify(state.nodes);
    for (const kind of kinds)
      for (const entry of await files(kind)) {
        try {
          const text = await readFile(join(folder(kind), entry.id), "utf8");
          if (kind === "positions") {
            if (text.trim() === state.start) return true;
          } else {
            const item = JSON.parse(text);
            if (
              item.start === state.start &&
              JSON.stringify(item.nodes) === tree
            )
              return true;
          }
        } catch {
          /* A missing or damaged file cannot protect unsaved changes. */
        }
      }
    return false;
  }
  return { folder, files, save, read, contains };
}
