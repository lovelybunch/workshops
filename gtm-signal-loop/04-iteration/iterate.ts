// The loop: each week, Thompson sampling decides how next week's drafts are
// spread across arms, the (simulated) reviewer approves them, replies come
// back, and the playbook page in Coconut is rewritten with a versioned write.
//
//   npm run iterate               # replay weeks 5 to 16 (a quarter) from the even-split history
//   npm run iterate -- --weeks 24 # run longer and watch it keep climbing
//
// It always replays from the end of 03's even-split history, so every run
// gives the same numbers. Each run adds fresh revisions to the playbook,
// which is the point: `pages.versions` and `pages.metadataHistory` show it
// evolving week by week.

import { analyse, loadLedgers, writeLedger, writeReport, type WeekLedger } from "../shared/analysis.js";
import { log } from "../shared/coconut.js";
import { ALL_ARMS, SEGMENTS } from "../shared/catalog.js";
import { SEED, SPACE, at, coco } from "../shared/env.js";
import { PLAYBOOK_PATH, writePlaybook, type PlaybookState } from "../shared/playbook.js";
import {
  SIM,
  TRUE_RATES,
  addRows,
  emptyCounts,
  evenSplit,
  expectedRate,
  oracle,
  prospectPool,
  reviewAndSend,
  shares,
  thompson,
  type CountsBySegment,
  type Draft,
  type SendRow,
} from "../shared/sim.js";
import { pct } from "../shared/stats.js";

const client = coco();
const flag = process.argv.indexOf("--weeks");
const WEEKS = flag >= 0 ? Number(process.argv[flag + 1]) : 12;

// 1. Start from the even-split history that 03 wrote.
const baseline = (await loadLedgers()).filter((l) => l.policy === "even-split");
if (!baseline.length) {
  console.error(`No even-split history in "${SPACE}". Run \`npm run simulate\` first.`);
  process.exit(1);
}
const startWeek = Math.max(...baseline.map((l) => l.week));
const counts: CountsBySegment = addRows(emptyCounts(), baseline.flatMap((l) => l.rows));
const allRows: SendRow[] = baseline.flatMap((l) => l.rows);
const lastTouched = new Map<string, number>();
for (const l of baseline) for (const r of l.rows) if (r[3]) lastTouched.set(r[0], l.week);

console.log(
  `Thompson sampling from week ${startWeek + 1} to ${startWeek + WEEKS} in "${SPACE}" (seed "${SEED}"), ` +
    `starting from ${allRows.filter((r) => r[3]).length} even-split sends.\n` +
    `Guardrails: ${SIM.capacity} drafts a week, one per account, a ${SIM.cooldownWeeks}-week cooldown, ` +
    `a draft a week for any arm with under 20 sends (at most 10% of drafts), and a human approves every draft.\n`,
);

/** Accounts we may not contact in `week` (the per-account cap). */
function cooldownFor(week: number): Set<string> {
  return new Set([...lastTouched].filter(([, w]) => week - w <= SIM.cooldownWeeks).map(([id]) => id));
}

/** Next week's drafts: deterministic for a given week and history. */
function plan(week: number): Draft[] {
  return thompson(week, prospectPool(week), counts, { cooldown: cooldownFor(week) });
}

function playbookState(throughWeek: number, next: Draft[]): PlaybookState {
  const a = analyse(allRows, throughWeek);
  const allocation = {} as PlaybookState["allocation"];
  for (const s of SEGMENTS) {
    const share = shares(next, s);
    allocation[s] = ALL_ARMS.map((arm) => {
      const row = a.segments[s].arms.find((x) => x.arm === arm)!;
      return { arm, share: share[arm], post: row.post, pBest: row.pBest };
    });
  }
  return { week: throughWeek, sends: a.sends, allocation };
}

// 2. The weekly loop.
interface WeekResult {
  week: number;
  policy: "even-split" | "thompson";
  expected: number;
  even: number;
  best: number;
  sent: number;
  replies: number;
}
const results: WeekResult[] = baseline.map((l) => ({
  week: l.week,
  policy: "even-split",
  expected: l.rows.reduce((s, r) => s + TRUE_RATES[r[1]][r[2]], 0) / l.rows.length,
  even: NaN,
  best: NaN,
  sent: l.rows.filter((r) => r[3]).length,
  replies: l.rows.filter((r) => r[4]).length,
}));

let next = plan(startWeek + 1);
for (let week = startWeek + 1; week <= startWeek + WEEKS; week++) {
  const drafts = next;
  const pool = prospectPool(week);
  const cooldown = cooldownFor(week);
  const eligible = pool.filter((p) => !cooldown.has(p.id));

  // Drafts go to review; only approved ones are sent. Then replies arrive.
  const rows = reviewAndSend(week, drafts);
  addRows(counts, rows);
  allRows.push(...rows);
  for (const r of rows) if (r[3]) lastTouched.set(r[0], week);
  const ledger: WeekLedger = { week, policy: "thompson", capacity: SIM.capacity, columns: ["prospect", "segment", "arm", "approved", "replied"], rows };
  await writeLedger(ledger);

  const result: WeekResult = {
    week,
    policy: "thompson",
    expected: expectedRate(drafts),
    even: expectedRate(evenSplit(week, eligible)),
    best: expectedRate(oracle(eligible)),
    sent: rows.filter((r) => r[3]).length,
    replies: rows.filter((r) => r[4]).length,
  };
  results.push(result);

  // Plan next week, then write it into the playbook with If-Match.
  next = plan(week + 1);
  const state = playbookState(week, next);
  const firstWeek = week === startWeek + 1;
  const outcome = await writePlaybook(state, {
    note: `Week ${week}: ${result.replies} replies from ${result.sent} sends`,
    beforeWrite: firstWeek ? teammateEdits : undefined,
  });
  const leaders = SEGMENTS.map((s) => {
    const top = [...state.allocation[s]].sort((x, y) => (y.pBest ?? 0) - (x.pBest ?? 0))[0]!;
    return `${s} → ${top.arm} (P(best) ${pct(top.pBest ?? 0, 0)})`;
  }).join("; ");
  console.log(
    `  week ${String(week).padStart(2)}  ${String(result.replies).padStart(2)}/${result.sent} replies  ` +
      `playbook v${outcome.version}${outcome.conflicts ? ` after ${outcome.conflicts} conflict` : ""}  ${leaders}`,
  );
}

// 3. The picture: expected reply rate per week, from the hidden truth.
console.log("\nExpected reply rate of what was sent each week (from the hidden truth).");
console.log("█ sent   ┊ even split on the same accounts   ▲ best possible (knows the truth)\n");
console.log(`          0%${" ".repeat(10)}10%${" ".repeat(10)}20%${" ".repeat(10)}30%`);
for (const r of results) {
  console.log(`  w${String(r.week).padStart(2, "0")} ${r.policy === "thompson" ? "TS  " : "even"} ${bar(r)}  ${pct(r.expected).padStart(5)}   realised ${pct(r.replies / r.sent).padStart(5)} (${r.replies}/${r.sent})`);
}

const loop = results.filter((r) => r.policy === "thompson");
const sent = loop.reduce((s, r) => s + r.sent, 0);
const replies = loop.reduce((s, r) => s + r.replies, 0);
const expTs = loop.reduce((s, r) => s + r.expected * r.sent, 0);
const expEven = loop.reduce((s, r) => s + r.even * r.sent, 0);
const expBest = loop.reduce((s, r) => s + r.best * r.sent, 0);
console.log(
  `\nWeeks ${startWeek + 1}-${startWeek + WEEKS}: ${replies} replies from ${sent} sends (${pct(replies / sent)}). ` +
    `Expected: Thompson ${pct(expTs / sent)}, even split ${pct(expEven / sent)}, best possible ${pct(expBest / sent)}.\n` +
    `That is about ${Math.round(expTs - expEven)} more replies than an even split over ${WEEKS} weeks, ` +
    `and ${Math.round(expBest - expTs)} short of perfect knowledge (the price of still learning).`,
);

// 4. Grade it against the truth (you can, here; in real life you can't).
const final = analyse(allRows, startWeek + WEEKS);
console.log("\nWhat the loop believes now vs the hidden truth:");
for (const s of SEGMENTS) {
  const believed = final.segments[s].leader;
  const truth = Object.entries(TRUE_RATES[s]).sort((a, b) => b[1] - a[1])[0]!;
  const ok = believed.arm === truth[0] ? "✅" : "❌";
  console.log(
    `  ${ok} ${s.padEnd(10)} believes ${believed.arm} (${pct(believed.post.mean)}, P(best) ${pct(believed.pBest, 0)}); truth ${truth[0]} (${pct(truth[1], 0)})`,
  );
}

// 5. The report and the playbook's history, from Coconut.
const report = await writeReport(final, results.map((r) => r.week));
console.log();
log("report", report);

const versions = await client.pages.versions(at(PLAYBOOK_PATH));
console.log(`\nPlaybook revisions (newest first, ${versions.items.length} in total):`);
for (const v of versions.items.slice(0, 6)) {
  console.log(`  v${String(v.version).padEnd(4)} ${v.createdAt.slice(0, 19)}  ${v.authorLabel.padEnd(14)} ${v.note ?? ""}`);
}

// Each weekly write patched the playbook's metadata once; every key it changed
// is an event in metadataHistory, stamped with the same time. Group them back
// into writes and show this run's (the newest WEEKS groups).
const history = await client.pages.metadataHistory(at(PLAYBOOK_PATH), { limit: 200 });
const writes = new Map<string, Record<string, unknown>>();
for (const e of [...history.items].reverse()) writes.set(e.createdAt, { ...writes.get(e.createdAt), [e.key]: e.value });
console.log("\nPlaybook metadata history for this run (pages.metadataHistory, one line per weekly write, changed keys only):");
for (const changed of [...writes.values()].slice(-WEEKS)) {
  const show = Object.entries(changed)
    .filter(([k]) => k.startsWith("leader-") || k.startsWith("p-best-"))
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${k}=${String(v)}`)
    .join("  ");
  console.log(`  w${String(changed.week ?? "?").padStart(2, "0")}  ${show}`);
}
console.log(`\nOpen ${SPACE}/${PLAYBOOK_PATH} to read the playbook as the team sees it.`);

// --- helpers -------------------------------------------------------------------

function bar(r: WeekResult): string {
  const width = 36; // 36 cells = 30%
  const cell = (x: number) => Math.max(0, Math.min(width - 1, Math.round((x / 0.3) * width)));
  const chars: string[] = Array.from({ length: width }, (_, i) => (i < cell(r.expected) ? "█" : " "));
  if (!Number.isNaN(r.even)) chars[cell(r.even)] = "┊";
  if (!Number.isNaN(r.best)) chars[cell(r.best)] = "▲";
  return chars.join("");
}

/**
 * A teammate edits the playbook between our read and our write. Our write
 * carries If-Match with the version we read, so it fails with
 * CocoVersionConflictError instead of erasing their note; writePlaybook
 * re-reads and re-applies on top of it.
 */
async function teammateEdits(readVersion: number): Promise<void> {
  const page = await client.pages.get(at(PLAYBOOK_PATH));
  const note = "- Kai (sales lead): holiday slowdown from 22 December. Keep the per-account cap; do not raise volume to compensate.";
  const head = page.content.includes("## Team notes") ? page.content.slice(0, page.content.indexOf("## Team notes")) : `${page.content}\n\n`;
  await client.pages.update(at(PLAYBOOK_PATH), {
    content: `${head}## Team notes\n\n${note}\n`,
    expectedVersion: readVersion,
    note: "Kai: team note",
  });
  console.log("    (staged) a teammate saved the playbook between the loop's read and its write");
}
