import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { z } from "zod";
const server = new McpServer({ name: "chess-mentor", version: "1.0.0" });
const base = "http://127.0.0.1:" + (process.env.CHESS_PORT || 37841);
async function request(path, data) {
  const res = await fetch(
    base + path,
    data
      ? {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(data),
        }
      : {},
  );
  const body = await res.json();
  if (!res.ok) throw Error(body.error || "Chess Mentor error");
  return body;
}
function tool(name, description, schema, fn) {
  server.tool(name, description, schema, async (args) => {
    try {
      return {
        content: [{ type: "text", text: JSON.stringify(await fn(args)) }],
      };
    } catch (e) {
      return {
        isError: true,
        content: [
          {
            type: "text",
            text:
              e.message === "fetch failed"
                ? "Запусти Chess Mentor на " + base
                : e.message,
          },
        ],
      };
    }
  });
}
tool(
  "get_position",
  "Read the current local analysis board when the user asks about a move. Compare last move with alternatives. Scores in centipawns or mate from White perspective. Do not change the board without request.",
  { analysis: z.boolean().default(true), deep: z.boolean().default(false) },
  async ({ analysis, deep }) => {
    const s = await request("/state");
    s.moves = s.moves.slice(0, s.index);
    if (analysis) {
      const run = (previous) =>
        request("/analysis", { previous, deep, version: s.version });
      const [now, prior] = await Promise.all([
        run(false),
        s.before ? run(true) : null,
      ]);
      if ((await request("/state")).version !== s.version)
        throw Error("Позиция изменилась во время анализа");
      s.currentLines = now.lines;
      s.previousLines = prior?.lines;
    }
    return s;
  },
);
const version = z.string().describe("Version returned by get_position");
tool(
  "make_move",
  "Play one legal SAN or UCI move on request. Replaces continuation when branching.",
  { version, move: z.string() },
  (b) => request("/change", { ...b, type: "move" }),
);
tool(
  "navigate",
  "Go to a ply in history, 0 for starting position.",
  { version, index: z.number().int().nonnegative() },
  (b) => request("/change", { ...b, type: "go" }),
);
const sq = z.string().regex(/^[a-h][1-8]$/);
tool(
  "annotate",
  "Draw arrows or circle squares on request. Empty marks clears them.",
  {
    version,
    marks: z
      .array(
        z.object({
          orig: sq,
          dest: sq.optional(),
          brush: z.enum(["red", "green", "yellow", "blue"]),
        }),
      )
      .max(32),
  },
  (b) => request("/change", { ...b, type: "mark" }),
);
await server.connect(new StdioServerTransport());
