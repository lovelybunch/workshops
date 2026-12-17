#!/usr/bin/env node
// Run before the session. Checks Node, the CLIs, .env (names only, never
// values), the stand-in Box server, Coconut and the target space.
//
//   npm run preflight
//   npm run preflight -- --space my-space

import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const ENV_FILE = `${ROOT}.env`;
const fileEnv = existsSync(ENV_FILE) ? process.loadEnvFile(ENV_FILE) ?? true : false;
const { values } = parseArgs({
  options: { space: { type: "string", default: process.env.COCO_SPACE ?? "driftwood-box" } },
});

let problems = 0;
const ok = (text) => console.log(`  ✓ ${text}`);
const note = (text) => console.log(`  - ${text}`);
const warn = (text) => {
  console.log(`  ! ${text}`);
  problems += 1;
};
const bin = (name) => `${ROOT}node_modules/.bin/${name}`;
const run = (name, args) => spawnSync(bin(name), args, { encoding: "utf8", env: process.env });

console.log("== tools");
const major = Number(process.versions.node.split(".")[0]);
if (major >= 24) ok(`node ${process.versions.node}`);
else warn(`node ${process.versions.node}: beachcomb declares node >= 24`);
for (const name of ["comb", "coco"]) {
  if (!existsSync(bin(name))) warn(`${name} not installed: run npm install`);
  else ok(`${name} ${run(name, ["--version"]).stdout.trim()}`);
}

console.log("\n== .env (names only)");
if (!fileEnv) note("no .env: copy .env.example to .env for the real Box and Claude path (rehearsals need none)");
for (const key of ["BOX_TOKEN", "ANTHROPIC_API_KEY", "COCO_BASE_URL", "COCO_API_KEY"]) {
  const value = process.env[key];
  if (value && !value.startsWith("replace-with")) ok(`${key} set`);
  else note(`${key} not set${key.startsWith("COCO") ? " (fine if you ran `npx coco auth login`)" : ""}`);
}

console.log("\n== Box stand-in (box-lagoon/server.mjs)");
const client = new Client({ name: "preflight", version: "0.1.0" });
try {
  await client.connect(
    new StdioClientTransport({
      command: process.execPath,
      args: [`${ROOT}box-lagoon/server.mjs`],
      stderr: "ignore",
    }),
  );
  const { tools } = await client.listTools();
  ok(`${tools.length} tools: ${tools.map((tool) => tool.name).join(", ")}`);
  const listed = await client.callTool({ name: "list_folder_content_by_folder_id", arguments: { folder_id: "0" } });
  const page = JSON.parse(listed.content[0].text);
  ok(`folder "0" holds ${page.total_count} entries (${page.entries.length} on the first page)`);
} catch (error) {
  warn(`stand-in failed: ${error.message}`);
} finally {
  await client.close().catch(() => undefined);
}

console.log(`\n== Coconut (space ${values.space})`);
const who = run("coco", ["whoami", "--json"]);
if (who.status !== 0) {
  warn(`coco cannot reach Coconut (exit ${who.status}). Rehearse with --local, or sign in: npx coco auth login`);
} else {
  ok("coco is signed in");
  const spaces = JSON.parse(run("coco", ["spaces", "list", "--json"]).stdout || "{}");
  const items = spaces.items ?? spaces.spaces ?? spaces;
  if (Array.isArray(items) && items.some((space) => space.slug === values.space)) ok(`space ${values.space} exists`);
  else warn(`space ${values.space} not found: create it in Coconut, or pass --space and --set target=<slug>`);
  const types = run("coco", ["records", "types", values.space, "--json"]);
  if (types.status === 0 && types.stdout.includes("vendor-contract")) ok("template vendor-contract exists (exercise 03)");
  else note("template vendor-contract not created yet (exercise 03 shows how)");
}

console.log("\n== drive");
const committed = readFileSync(`${ROOT}box-lagoon/drive/2026-11-20 Vendor Sync Notes.md`, "utf8");
if (committed.includes("Vendor sync")) ok("box-lagoon/drive is present");
if (existsSync(`${ROOT}.lagoon/drive`)) note(".lagoon/drive exists (npm run tide -- --reset restores it)");

console.log("");
if (problems > 0) {
  console.log(`${problems} problem(s) found.`);
  process.exit(1);
}
console.log("Ready.");
