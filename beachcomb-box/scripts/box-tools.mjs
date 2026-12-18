#!/usr/bin/env node
// Ask an MCP server what tools it has, with their input schemas, before you
// write (or trust) a beachcomb `list` / `read` mapping. Optionally call one
// tool and print the raw result, to see where the files array and the text are.
//
//   node scripts/box-tools.mjs                     Box: BOX_MCP_URL with BOX_TOKEN from .env
//   node scripts/box-tools.mjs --lagoon            the local stand-in (box-lagoon/server.mjs)
//   node scripts/box-tools.mjs --call list_folder_content_by_folder_id '{"folder_id":"0"}'
//   node scripts/box-tools.mjs --lagoon --call get_file_content '{"file_id":"..."}'
//
// The token is sent only to BOX_MCP_URL and is never printed.

import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const ENV_FILE = fileURLToPath(new URL("../.env", import.meta.url));
if (existsSync(ENV_FILE)) process.loadEnvFile(ENV_FILE);

const args = process.argv.slice(2);
const lagoon = args.includes("--lagoon");
const at = args.indexOf("--call");
const call = at >= 0 ? { name: args[at + 1], arguments: JSON.parse(args[at + 2] ?? "{}") } : undefined;
const MAX_PRINT = 4000;

let transport;
if (lagoon) {
  transport = new StdioClientTransport({
    command: process.execPath,
    args: [fileURLToPath(new URL("../box-lagoon/server.mjs", import.meta.url))],
    stderr: "ignore",
  });
} else {
  const url = process.env.BOX_MCP_URL ?? "https://mcp.box.com";
  const token = process.env.BOX_TOKEN;
  if (!token) {
    console.error("BOX_TOKEN is not set. Put it in .env (see .env.example), or use --lagoon for the stand-in.");
    process.exit(2);
  }
  transport = new StreamableHTTPClientTransport(new URL(url), {
    requestInit: { headers: { Authorization: `Bearer ${token}` } },
  });
  console.error(`Connecting to ${url} ...`);
}

const client = new Client({ name: "beachcomb-box-tools", version: "0.1.0" });
try {
  await client.connect(transport);
  const info = client.getServerVersion();
  console.log(`Server: ${info?.name ?? "?"} ${info?.version ?? ""}\n`);

  if (call) {
    const result = await client.callTool(call);
    const text = JSON.stringify(result, null, 2);
    console.log(text.length > MAX_PRINT ? `${text.slice(0, MAX_PRINT)}\n... (${text.length} chars)` : text);
  } else {
    const { tools } = await client.listTools();
    for (const tool of tools) {
      console.log(`## ${tool.name}`);
      if (tool.description) console.log(tool.description.trim());
      console.log(`input: ${JSON.stringify(tool.inputSchema?.properties ?? {}, null, 2)}`);
      if (tool.inputSchema?.required?.length) console.log(`required: ${tool.inputSchema.required.join(", ")}`);
      if (tool.outputSchema) console.log(`output: ${JSON.stringify(tool.outputSchema, null, 2)}`);
      console.log("");
    }
    console.log(`${tools.length} tool(s).`);
  }
} catch (error) {
  console.error(`Failed: ${error.message}`);
  process.exitCode = 1;
} finally {
  await client.close().catch(() => undefined);
}
