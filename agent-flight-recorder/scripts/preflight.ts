// Checks your setup before the workshop. Offline checks first, then Coconut.
//
//   npm run preflight

import { CocoClient } from "coconut-sdk";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { MODEL, SPACE } from "../shared/env.js";

let ok = true;
const pass = (msg: string) => console.log(`  ok    ${msg}`);
const warn = (msg: string) => console.log(`  note  ${msg}`);
const fail = (msg: string) => {
  ok = false;
  console.log(`  FAIL  ${msg}`);
};

console.log("Preflight\n");
const [major, minor] = process.versions.node.split(".").map(Number);
if (major! > 22 || (major === 22 && minor! >= 15)) pass(`Node ${process.versions.node}`);
else fail(`Node ${process.versions.node}: the OpenTelemetry SDK 3.x packages need Node 22.15 or later`);

if (existsSync(fileURLToPath(new URL("../.env", import.meta.url)))) pass(".env found");
else warn("no .env: copy .env.example to .env (exercise 01 runs without it)");

const baseUrl = process.env.COCO_BASE_URL;
const apiKey = process.env.COCO_API_KEY;
if (!baseUrl || !apiKey || apiKey.startsWith("replace-")) {
  fail("COCO_BASE_URL / COCO_API_KEY not set: needed from exercise 02 on");
} else {
  const client = new CocoClient({ baseUrl, apiKey, orgSlug: process.env.COCO_ORG_SLUG });
  try {
    await client.health();
    pass(`Coconut reachable at ${baseUrl}`);
    const session = await client.session();
    const scopes = session.principal.scopes;
    if (scopes.includes("write")) pass(`${session.principal.kind} credential with scopes ${scopes.join(", ")}`);
    else fail(`credential scopes are ${scopes.join(", ")}: the flight recorder needs write`);
    const spaces = await client.spaces.list();
    if (spaces.items.some((s) => s.slug === SPACE)) pass(`space "${SPACE}" exists`);
    else fail(`space "${SPACE}" not found: create it in Coconut, or set COCO_SPACE`);
  } catch (err) {
    fail(`Coconut: ${(err as Error).message}`);
  }
}

if (process.env.ANTHROPIC_API_KEY) pass(`ANTHROPIC_API_KEY set (model ${MODEL})`);
else warn("no ANTHROPIC_API_KEY: use --mock, or `ant auth login` for real Claude runs");

const otlp = process.env.OTEL_EXPORTER_OTLP_ENDPOINT;
warn(otlp ? `OTLP endpoint ${otlp}` : "no OTEL_EXPORTER_OTLP_ENDPOINT: the otlp exporter would use http://localhost:4318");

console.log(ok ? "\nReady." : "\nFix the FAIL lines above.");
process.exitCode = ok ? 0 : 1;
