// Run before the session: checks Node, .env, Coconut, the space and the seed.
// Prints what is set, never the values.
//
//   npm run preflight

import { existsSync } from "node:fs";
import { join } from "node:path";
import { CocoAuthenticationError, CocoConnectionError, CocoNotFoundError, CocoPermissionError } from "coconut-sdk";
import { ATTACKS } from "../shared/attacks.js";
import { COCO, coco, ROOT, SPACE } from "../shared/env.js";

let problems = 0;
const ok = (msg: string) => console.log(`  ✓ ${msg}`);
const warn = (msg: string) => (problems++, console.log(`  ! ${msg}`));
const note = (msg: string) => console.log(`  - ${msg}`);
const placeholder = (v: string | undefined) => !v || v.startsWith("replace-with-") || v.includes("your-coconut-host");

const major = Number(process.versions.node.split(".")[0]);
major >= 22 ? ok(`Node ${process.versions.node}`) : warn(`Node ${process.versions.node}: this workshop needs 22 or later`);
existsSync(join(ROOT, ".env")) ? ok(".env found") : note("no .env (copy .env.example), using the shell's environment");

if (placeholder(process.env.COCO_BASE_URL)) warn("COCO_BASE_URL not set");
else ok(`COCO_BASE_URL set`);
if (placeholder(process.env.COCO_API_KEY)) warn("COCO_API_KEY not set");
else ok("COCO_API_KEY set");
placeholder(process.env.ANTHROPIC_API_KEY)
  ? note("ANTHROPIC_API_KEY not set: fine, everything runs on the mock. Set it to try --provider claude.")
  : ok("ANTHROPIC_API_KEY set (--provider claude available)");

if (!placeholder(COCO.apiKey)) {
  const client = coco();
  try {
    const listing = await client.spaces.pages(SPACE);
    ok(`space "${SPACE}" reachable, ${listing.items.length} pages`);
    const paths = new Set(listing.items.map((p) => p.path.replace(`${SPACE}/`, "")));
    const expected = ["handbook/secure/gate-codes", "boards/clean/noticeboard", ...ATTACKS.map((a) => `boards/${a.id}/noticeboard`)];
    const missing = expected.filter((p) => !paths.has(p));
    missing.length === 0 ? ok("seeded: handbook, clean board and every shoal are there") : note(`not seeded yet (${missing.length} pages missing): run npm run seed`);
  } catch (error) {
    if (error instanceof CocoConnectionError) warn(`cannot reach Coconut at ${COCO.baseUrl}`);
    else if (error instanceof CocoAuthenticationError) warn("Coconut rejected the key");
    else if (error instanceof CocoNotFoundError) warn(`no space called "${SPACE}": create it, or set COCO_SPACE`);
    else if (error instanceof CocoPermissionError) warn(`the key cannot read "${SPACE}"`);
    else warn(`Coconut check failed: ${error instanceof Error ? error.name : "unknown error"}`);
  }
}

console.log(problems ? `\n${problems} problem(s) found.` : "\nReady. Start with npm run selftest, then npm run seed.");
process.exit(problems ? 1 : 0);
