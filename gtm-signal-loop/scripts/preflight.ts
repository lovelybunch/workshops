// Checks your setup before the workshop: Node, Coconut, the space, Claude.
//
//   npm run preflight
//   REHEARSAL=1 npm run preflight   # skip the Claude check

import { COCO, JUDGE_MODEL, DRAFT_MODEL, REHEARSAL, SPACE, claude, coco } from "../shared/env.js";

let problems = 0;
const ok = (msg: string) => console.log(`  ✅ ${msg}`);
const bad = (msg: string, fix: string) => {
  problems++;
  console.log(`  ❌ ${msg}\n     → ${fix}`);
};

console.log("Preflight\n");

const major = Number(process.versions.node.split(".")[0]);
if (major >= 22) ok(`Node ${process.versions.node}`);
else bad(`Node ${process.versions.node}`, "Install Node 22 or later.");

if (COCO.apiKey === "replace-with-your-key") bad("COCO_API_KEY is not set", "Copy .env.example to .env and add a Coconut key that can edit the space.");

try {
  await coco().health();
  const session = await coco().session();
  const scopes = session.principal.scopes.join(", ");
  if (session.principal.scopes.includes("write")) ok(`Coconut at ${COCO.baseUrl} (${session.principal.kind} key, scopes: ${scopes})`);
  else bad(`Coconut key is read-only (scopes: ${scopes})`, "The exercises write records: use a key with write scope.");
  const spaces = await coco().spaces.list();
  if (spaces.items.some((s) => s.slug === SPACE)) ok(`Space "${SPACE}" exists`);
  else bad(`Space "${SPACE}" not found`, `Create it in Coconut, or set COCO_SPACE to one of: ${spaces.items.map((s) => s.slug).join(", ")}`);
} catch (err) {
  bad(`Coconut at ${COCO.baseUrl}: ${(err as Error).message}`, "Check COCO_BASE_URL and COCO_API_KEY.");
}

if (REHEARSAL) {
  ok("Claude: rehearsal mode, no key needed");
} else {
  try {
    for (const model of new Set([JUDGE_MODEL, DRAFT_MODEL])) {
      const info = await claude().models.retrieve(model);
      ok(`Claude can see ${info.id}`);
    }
  } catch (err) {
    bad(`Claude: ${(err as Error).message.split("\n")[0]}`, "Run `ant auth login` or set ANTHROPIC_API_KEY. Or rehearse offline with REHEARSAL=1.");
  }
}

console.log(problems ? `\n${problems} problem(s) to fix.` : "\nReady. Start with: npm run seed");
process.exit(problems ? 1 : 0);
