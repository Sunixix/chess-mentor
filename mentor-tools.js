import { z } from "zod";
export function registerTools(tool, request) {
  function position(s, history = false) {
    const { fen, before, last, index, version, marks, turn, over } = s;
    const result = { fen, before, last, index, version, marks, turn, over };
    if (s.opening)
      result.opening = {
        eco: s.opening.eco,
        name: s.opening.name,
        exact: s.opening.exact,
      };
    if (history)
      Object.assign(result, {
        start: s.start,
        moves: s.moves.slice(0, index),
        pgn: s.pgn,
      });
    return result;
  }

  tool(
    "get_position",
    "Read the current local analysis board when the user asks about a move. Compare last move with alternatives. Scores in centipawns or mate from White perspective. Do not change the board without request.",
    {
      analysis: z.boolean().default(true),
      deep: z.boolean().default(false),
      history: z
        .boolean()
        .default(false)
        .describe("Include moves and PGN only when game history is needed"),
    },
    async ({ analysis, deep, history }) => {
      const s = position(await request("/state"), history);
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
    "get_opening",
    "Identify the local opening by position without Stockfish. exact=false means last named ancestor at ply, inBook refers to current position. PGN is the catalogue line, not necessarily played moves.",
    { version: version.optional() },
    (b) => request("/book", { ...b, view: "opening" }),
  );
  tool(
    "get_book_moves",
    "Read local theory continuations without moving pieces. Optional line explores up to 8 hypothetical SAN/UCI plies. Order is catalogue coverage, not popularity or evaluation. No statistics.",
    {
      version: version.optional(),
      line: z.array(z.string().max(12)).max(8).optional(),
      limit: z.number().int().min(1).max(20).default(5),
    },
    (b) => request("/book", { ...b, view: "moves" }),
  );
  tool(
    "search_openings",
    "Find catalogue PGNs by English name, common Russian name or ECO code. Does not change the board.",
    {
      query: z.string().trim().min(1).max(100),
      limit: z.number().int().min(1).max(10).default(3),
      offset: z.number().int().nonnegative().default(0),
    },
    (b) => request("/book", { ...b, view: "search" }),
  );
  tool(
    "make_move",
    "Play one legal SAN or UCI move on request. Preserves other variations.",
    { version, move: z.string() },
    (b) => request("/change", { ...b, type: "move" }).then((s) => position(s)),
  );
  tool(
    "navigate",
    "Go to a ply in history, 0 for starting position.",
    { version, index: z.number().int().nonnegative() },
    (b) => request("/change", { ...b, type: "go" }).then((s) => position(s)),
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
    (b) => request("/change", { ...b, type: "mark" }).then((s) => position(s)),
  );
}
