// Four weeks of outreach with an even split across arms, the way most teams
// start: every signal, angle and channel gets a fair share. The replies come
// from the hidden truth in shared/sim.ts. Each week's ledger is written to
// Coconut as a JSON page, `outcomes/week-NN.json`.
//
//   npm run simulate              # weeks 1 to 4
//   npm run simulate -- --weeks 6 # more history, if you want tighter intervals

import { writeLedger } from "../shared/analysis.js";
import { log } from "../shared/coconut.js";
import { SEED, SPACE } from "../shared/env.js";
import { SIM, evenSplit, prospectPool, reviewAndSend } from "../shared/sim.js";
import { pct } from "../shared/stats.js";

const flag = process.argv.indexOf("--weeks");
const weeks = flag >= 0 ? Number(process.argv[flag + 1]) : 4;

console.log(
  `Simulating ${weeks} weeks of even-split outreach into "${SPACE}" (seed "${SEED}"): ` +
    `${SIM.poolPerWeek} fresh-signal accounts a week, ${SIM.capacity} drafts, ${pct(SIM.approvalRate, 0)} approved by the reviewer.\n`,
);

for (let week = 1; week <= weeks; week++) {
  const drafts = evenSplit(week, prospectPool(week));
  const rows = reviewAndSend(week, drafts);
  const sent = rows.filter((r) => r[3]).length;
  const replies = rows.filter((r) => r[4]).length;
  const written = await writeLedger({
    week,
    policy: "even-split",
    capacity: SIM.capacity,
    columns: ["prospect", "segment", "arm", "approved", "replied"],
    rows,
  });
  log("ledger", written, `${drafts.length} drafts, ${sent} sent, ${replies} replies (${pct(replies / sent)})`);
}

console.log("\nNext: npm run analyze");
