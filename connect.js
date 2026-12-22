import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
const result = spawnSync(
  "codex",
  [
    "mcp",
    "add",
    "chess-mentor",
    "--",
    process.execPath,
    fileURLToPath(new URL("./mcp.js", import.meta.url)),
  ],
  { stdio: "inherit" },
);
if (result.error) console.error(result.error.message);
process.exitCode = result.status ?? 1;
