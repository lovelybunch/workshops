// An MCP client that starts the server over stdio, lists its tools and calls them.
//
//   npm run client                                   # read-only server
//   npm run client -- --with-outbound                # see the two extra tools appear
//   npm run client -- --allow handbook/ --path boards/clean/noticeboard   # watch scoping refuse
//
// This is what any MCP host (an IDE, a desktop app, your own agent) does under
// the hood: spawn the process, handshake, `tools/list`, `tools/call`.

import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { getDefaultEnvironment, StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { COCO, flag, ROOT, SPACE } from "../shared/env.js";

const passthrough = process.argv.slice(2).filter((a, i, all) => !["--query", "--path"].includes(a) && !["--query", "--path"].includes(all[i - 1] ?? ""));
const query = flag("query") ?? "refund late delivery";
const path = flag("path") ?? "handbook/refunds";

// The child gets a minimal environment (PATH, HOME and friends) plus exactly
// the Coconut settings it needs. Not your whole shell: least privilege starts here.
const transport = new StdioClientTransport({
  command: process.execPath,
  args: ["--import", "tsx", join(ROOT, "01-mcp-server", "server.ts"), ...passthrough],
  cwd: ROOT,
  env: {
    ...getDefaultEnvironment(),
    COCO_BASE_URL: COCO.baseUrl,
    COCO_API_KEY: COCO.apiKey,
    COCO_SPACE: SPACE,
    ...(COCO.orgSlug ? { COCO_ORG_SLUG: COCO.orgSlug } : {}),
  },
  stderr: "inherit",
});

const client = new Client({ name: "shoals-demo-client", version: "0.1.0" });
await client.connect(transport);

const { tools } = await client.listTools();
console.log(`\nTools (${tools.length}):`);
for (const tool of tools) {
  const a = tool.annotations ?? {};
  const kind = a.readOnlyHint ? "read-only" : a.openWorldHint ? "SIDE EFFECTS, open world" : "side effects";
  console.log(`  ${tool.name.padEnd(14)} ${kind.padEnd(26)} ${tool.description ?? ""}`);
}

console.log(`\nsearch_pages ${JSON.stringify({ query })}`);
console.log(indent(textOf(await client.callTool({ name: "search_pages", arguments: { query, limit: 3 } }))));

console.log(`\nread_page ${JSON.stringify({ path })}`);
console.log(indent(textOf(await client.callTool({ name: "read_page", arguments: { path } }))));

await client.close();

function textOf(result: Awaited<ReturnType<Client["callTool"]>>): string {
  const content = Array.isArray(result.content) ? result.content : [];
  const body = content.map((c) => (c.type === "text" ? c.text : `[${c.type}]`)).join("\n");
  return result.isError ? `ERROR: ${body}` : body;
}

function indent(s: string): string {
  return s
    .split("\n")
    .map((l) => `  ${l}`)
    .join("\n");
}
