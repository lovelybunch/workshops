#!/usr/bin/env node
// Run comb against the Box stand-in instead of Box. From an exercise folder:
//
//   ../lagoon.mjs run beachcomb.yml -e rehearsal --local
//   ../lagoon.mjs changes ../03-typed-records/beachcomb.yml -e parrot
//
// It does three things and then runs comb with your arguments:
//
// 1. Loads the workshop's .env into the environment, so the coco CLI that
//    beachcomb starts sees COCO_BASE_URL / COCO_API_KEY. (beachcomb reads
//    .env files for itself, but does not pass them on to coco.)
// 2. Starts the parrot (box-lagoon/parrot.mjs) if nothing answers on its
//    port, and stops it afterwards.
// 3. Adds the one flag that swaps Box for the stand-in. beachcomb only takes
//    a local server's command from the command line, never from the YAML:
//
//    --set 'sources.corpus.server={"command":"<node>","args":["<abs path>/box-lagoon/server.mjs"]}'
//
//    A whole-object --set replaces the YAML's `server` (Box URL and headers)
//    instead of merging into it.

import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { delimiter, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const ENV_FILE = join(HERE, ".env");
if (existsSync(ENV_FILE)) process.loadEnvFile(ENV_FILE);

const PARROT_PORT = 8799;
const args = process.argv.slice(2);
const command = args[0];
if (!["run", "plan", "changes", "validate"].includes(command)) {
  console.error("usage: lagoon.mjs <run|plan|changes|validate> <pipeline.yml> [comb flags]");
  process.exit(2);
}

// LAGOON_DRIVE serves another folder (the selftest uses the committed drive).
const drive = process.env.LAGOON_DRIVE ? [resolve(process.env.LAGOON_DRIVE)] : [];
const server = { command: process.execPath, args: [join(HERE, "box-lagoon", "server.mjs"), ...drive] };
const comb = join(HERE, "node_modules", "beachcomb", "dist", "index.js");
const env = { ...process.env, PATH: [join(HERE, "node_modules", ".bin"), process.env.PATH].join(delimiter) };

async function parrotUp() {
  try {
    return (await fetch(`http://127.0.0.1:${PARROT_PORT}/health`)).ok;
  } catch {
    return false;
  }
}

let parrot;
if (command !== "validate" && !(await parrotUp())) {
  parrot = spawn(process.execPath, [join(HERE, "box-lagoon", "parrot.mjs"), String(PARROT_PORT)], {
    stdio: ["ignore", "ignore", "ignore"],
  });
  for (let tries = 0; tries < 50 && !(await parrotUp()); tries += 1) {
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
}

const child = spawn(
  process.execPath,
  [comb, ...args, "--set", `sources.corpus.server=${JSON.stringify(server)}`],
  { stdio: "inherit", env },
);
child.on("exit", (code, signal) => {
  parrot?.kill();
  process.exit(code ?? (signal ? 1 : 0));
});
