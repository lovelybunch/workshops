// The whole loop, offline-model, end to end: what you would run in the
// workshop, with the mock in place of Claude. Re-runnable.
//
//   npm run rehearse

import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const steps: Array<[string, string[]]> = [
  ["01-signal-model/seed.ts", []],
  ["01-signal-model/verify.ts", []],
  ["01-signal-model/score.ts", []],
  ["02-outreach-strategy/draft.ts", []],
  ["02-outreach-strategy/approve.ts", []],
  ["02-outreach-strategy/approve.ts", ["palm-ridge-capital"]],
  ["02-outreach-strategy/approve.ts", ["tidepool-health", "--reject", "Priya moved to the board; find her successor"]],
  ["03-response-analysis/simulate.ts", []],
  ["03-response-analysis/analyze.ts", ["--through", "4"]],
  ["04-iteration/iterate.ts", []],
];

for (const [script, args] of steps) {
  console.log(`\n━━━ ${[script, ...args].join(" ")} ━━━\n`);
  const run = spawnSync(process.execPath, ["--import", "tsx", script, ...args], {
    cwd: root,
    stdio: "inherit",
    env: { ...process.env, REHEARSAL: "1" },
  });
  if (run.status !== 0) {
    console.error(`\n${script} failed (exit ${run.status}).`);
    process.exit(run.status ?? 1);
  }
}
console.log("\nRehearsal complete.");
