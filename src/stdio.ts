import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { buildMcpServer } from "./mcp.js";
import { startHttp } from "./http.js";

// stdio mode for local agents (Claude Code, Cursor, Codex). Also serves the
// editor so the user can watch edits land. Never write to stdout here.
startHttp();
await buildMcpServer("agent").connect(new StdioServerTransport());
