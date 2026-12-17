// The weekly response report: reads every ledger from Coconut, works out what
// the replies do and do not tell you, prints it, and lands it as
// `reports/response` with its headline numbers in metadata.
//
//   npm run analyze                 # all weeks in the space
//   npm run analyze -- --through 4  # as you would have seen it after week 4
//   npm run analyze -- --truth      # also print the hidden truth, to grade it

import { analyse, loadLedgers, renderReport, writeReport, REPORT_PATH } from "../shared/analysis.js";
import { log } from "../shared/coconut.js";
import { SEGMENTS } from "../shared/catalog.js";
import { SPACE, at, coco } from "../shared/env.js";
import { TRUE_RATES } from "../shared/sim.js";
import { pct } from "../shared/stats.js";

const flag = process.argv.indexOf("--through");
const through = flag >= 0 ? Number(process.argv[flag + 1]) : Infinity;

const ledgers = await loadLedgers(through);
if (!ledgers.length) {
  console.error(`No outcomes in "${SPACE}". Run \`npm run simulate\` first.`);
  process.exit(1);
}
const weeks = ledgers.map((l) => l.week);
const analysis = analyse(
  ledgers.flatMap((l) => l.rows),
  weeks[weeks.length - 1]!,
);

console.log(renderReport(analysis, weeks));

if (process.argv.includes("--truth")) {
  console.log("## The hidden truth (you never get this in real life)\n");
  for (const s of SEGMENTS) {
    const ranked = Object.entries(TRUE_RATES[s]).sort((a, b) => b[1] - a[1]);
    console.log(`${s}: ${ranked.slice(0, 3).map(([arm, r]) => `${arm} ${pct(r, 0)}`).join(", ")}, ...`);
  }
  console.log();
}

const written = await writeReport(analysis, weeks);
log("report", written);

// How the headline has moved, run by run: the report's metadata history.
const history = await coco().pages.metadataHistory(at(REPORT_PATH), { limit: 100 });
const moves = history.items
  .filter((e) => e.key.startsWith("leader-") || e.key === "through-week")
  .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.key.localeCompare(b.key));
if (moves.length) {
  console.log("\nReport metadata history (oldest first):");
  for (const e of moves.slice(-12)) {
    console.log(`  ${e.createdAt.slice(0, 19)}  ${e.key.padEnd(18)} ${String(e.previousValue ?? "∅")} → ${String(e.value)}`);
  }
}
console.log(ledgers.some((l) => l.policy === "thompson") ? "\nNext: npm run draft, to draft real accounts from the learned playbook" : "\nNext: npm run iterate");
