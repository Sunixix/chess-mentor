import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { registerTools } from "./mentor-tools.js";
const server = new McpServer({ name: "chess-mentor", version: "1.3.0" });
const base = "http://127.0.0.1:" + (process.env.CHESS_PORT || 37842);
async function request(path, data) {
  const res = await fetch(base + path, {
    method: data ? "POST" : "GET",
    headers: { "X-Chess-Mentor": "mcp", "Content-Type": "application/json" },
    body: data ? JSON.stringify(data) : undefined,
  });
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
                ? "Открой приложение Chess Mentor"
                : e.message,
          },
        ],
      };
    }
  });
}
registerTools(tool, request);
await server.connect(new StdioServerTransport());
