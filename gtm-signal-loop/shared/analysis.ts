// Reading the replies honestly: posteriors per arm per segment, the chance
// each arm is best, whether the gap between the top two is real, how many
// sends it would take to know, and what pooling the segments would hide.
//
// Used by 03 (the weekly report) and 04 (the loop that acts on it).

import { ALL_ARMS, OUTREACH_SIGNALS, SEGMENTS, parseArm, type Arm, type Segment } from "./catalog.js";
import { patchChanged, syncPage, type SyncResult } from "./coconut.js";
import { SEED, SPACE, coco } from "./env.js";
import { rngFor } from "./rng.js";
import { addRows, emptyCounts, type CountsBySegment, type SendRow } from "./sim.js";
import { REPLY_PRIOR, pct, posterior as posteriorWith, probBest, probGreater, sendsPerArm, type Counts, type Posterior } from "./stats.js";

const posterior = (c: Counts) => posteriorWith(c, REPLY_PRIOR);

// --- The ledger in Coconut -----------------------------------------------------

export interface WeekLedger {
  week: number;
  policy: "even-split" | "thompson";
  capacity: number;
  columns: ["prospect", "segment", "arm", "approved", "replied"];
  rows: SendRow[];
}

export function ledgerPath(week: number): string {
  return `outcomes/week-${String(week).padStart(2, "0")}.json`;
}

/** One JSON page per week. JSON pages are stored and returned verbatim. */
export async function writeLedger(ledger: WeekLedger): Promise<SyncResult> {
  const body = JSON.stringify({ ...ledger, rows: "__ROWS__" }, null, 2).replace(
    '"__ROWS__"',
    `[\n${ledger.rows.map((r) => `    ${JSON.stringify(r)}`).join(",\n")}\n  ]`,
  );
  return syncPage(ledgerPath(ledger.week), { title: `Outcomes, week ${ledger.week}`, content: body });
}

/** Every week's ledger in the space, oldest first. */
export async function loadLedgers(upToWeek = Infinity): Promise<WeekLedger[]> {
  const listing = await coco().spaces.pages(SPACE);
  const paths = listing.items
    .map((p) => p.path.replace(`${SPACE}/`, ""))
    .filter((p) => /^outcomes\/week-\d+\.json$/.test(p))
    .sort();
  const ledgers: WeekLedger[] = [];
  for (const path of paths) {
    const page = await coco().pages.get(`${SPACE}/${path}`);
    const ledger = JSON.parse(page.content) as WeekLedger;
    if (ledger.week <= upToWeek) ledgers.push(ledger);
  }
  return ledgers.sort((a, b) => a.week - b.week);
}

// --- Analysis ------------------------------------------------------------------

export interface SegmentAnalysis {
  segment: Segment;
  arms: Array<{ arm: Arm; post: Posterior; pBest: number }>;
  leader: { arm: Arm; post: Posterior; pBest: number };
  runnerUp: { arm: Arm; post: Posterior; pBest: number };
  /** P(leader's true rate > runner-up's true rate). */
  pLeaderBeatsRunnerUp: number;
  /** Sends per arm a classic test would want to separate the two observed rates. */
  sendsNeeded: number;
  channel: { email: Posterior; linkedin: Posterior; pLinkedinBetter: number };
  signal: Array<{ signal: string; post: Posterior }>;
  angle: { specific: Posterior; peerProof: Posterior; pSpecificBetter: number };
}

export interface Analysis {
  throughWeek: number;
  sends: number;
  replies: number;
  counts: CountsBySegment;
  segments: Record<Segment, SegmentAnalysis>;
  pooled: { leader: Arm; post: Posterior; bySegment: Record<Segment, Posterior>; pBoutiqueHigher: number };
}

function sum(counts: Counts[]): Counts {
  return counts.reduce((acc, c) => ({ sends: acc.sends + c.sends, replies: acc.replies + c.replies }), { sends: 0, replies: 0 });
}

export function verdict(p: number): string {
  if (p >= 0.95) return "real (95%+)";
  if (p >= 0.8) return "leaning, keep testing";
  return "can't tell yet";
}

export function analyse(rows: SendRow[], throughWeek: number): Analysis {
  const counts = addRows(emptyCounts(), rows);
  const segments = {} as Record<Segment, SegmentAnalysis>;

  for (const segment of SEGMENTS) {
    const c = counts[segment];
    const posts = Object.fromEntries(ALL_ARMS.map((a) => [a, posterior(c[a])])) as Record<Arm, Posterior>;
    const pBest = probBest(rngFor(SEED, "p-best", segment, throughWeek), posts);
    const arms = ALL_ARMS.map((arm) => ({ arm, post: posts[arm], pBest: pBest[arm] })).sort(
      (a, b) => b.pBest - a.pBest || b.post.mean - a.post.mean,
    );
    const leader = arms[0]!;
    const runnerUp = arms[1]!;

    const byChannel = (ch: string) => posterior(sum(ALL_ARMS.filter((a) => parseArm(a).channel === ch).map((a) => c[a])));
    const email = byChannel("email");
    const linkedin = byChannel("linkedin");
    const specific = posterior(sum(ALL_ARMS.filter((a) => parseArm(a).angle !== "peer-proof").map((a) => c[a])));
    const peerProof = posterior(sum(ALL_ARMS.filter((a) => parseArm(a).angle === "peer-proof").map((a) => c[a])));

    segments[segment] = {
      segment,
      arms,
      leader,
      runnerUp,
      pLeaderBeatsRunnerUp: probGreater(leader.post, runnerUp.post),
      sendsNeeded: sendsPerArm(leader.post.mean, runnerUp.post.mean),
      channel: { email, linkedin, pLinkedinBetter: probGreater(linkedin, email) },
      signal: OUTREACH_SIGNALS.map((signal) => ({
        signal,
        post: posterior(sum(ALL_ARMS.filter((a) => parseArm(a).signal === signal).map((a) => c[a]))),
      })),
      angle: { specific, peerProof, pSpecificBetter: probGreater(specific, peerProof) },
    };
  }

  // What you would conclude if you threw both segments into one bucket.
  const pooledPosts = ALL_ARMS.map((arm) => ({
    arm,
    post: posterior(sum(SEGMENTS.map((s) => counts[s][arm]))),
  })).sort((a, b) => b.post.mean - a.post.mean);
  const pooledLeader = pooledPosts[0]!;
  const bySegment = Object.fromEntries(SEGMENTS.map((s) => [s, posterior(counts[s][pooledLeader.arm])])) as Record<Segment, Posterior>;

  const all = sum(SEGMENTS.flatMap((s) => ALL_ARMS.map((a) => counts[s][a])));
  return {
    throughWeek,
    sends: all.sends,
    replies: all.replies,
    counts,
    segments,
    pooled: {
      leader: pooledLeader.arm,
      post: pooledLeader.post,
      bySegment,
      pBoutiqueHigher: probGreater(bySegment.boutique, bySegment["mid-market"]),
    },
  };
}

// --- The report ----------------------------------------------------------------

const ci = (p: Posterior) => `${pct(p.mean)} [${pct(p.lo)}, ${pct(p.hi)}]`;

export function renderReport(a: Analysis, weeks: number[]): string {
  const lines: string[] = [
    `# Response report, through week ${a.throughWeek}`,
    "",
    `${a.sends} sends, ${a.replies} replies (${pct(a.replies / Math.max(1, a.sends))}) across weeks ${weeks[0]} to ${weeks[weeks.length - 1]}. ` +
      "Rates are posterior means with 95% credible intervals (Beta(1, 9) prior: 10%, worth ten sends). P(best) is the chance an arm has the highest true rate in its segment.",
    "",
  ];

  for (const segment of SEGMENTS) {
    const s = a.segments[segment];
    lines.push(`## ${segment}`, "");
    lines.push("| Arm | Replies/sends | Reply rate, 95% interval | P(best) |", "| --- | --- | --- | --- |");
    for (const x of s.arms) lines.push(`| \`${x.arm}\` | ${x.post.replies}/${x.post.sends} | ${ci(x.post)} | ${pct(x.pBest, 0)} |`);
    lines.push(
      "",
      `**Is the lead real?** \`${s.leader.arm}\` beats \`${s.runnerUp.arm}\` with probability ${pct(s.pLeaderBeatsRunnerUp, 0)}: ${verdict(s.pLeaderBeatsRunnerUp)}.`,
      `A classic test would want about ${Number.isFinite(s.sendsNeeded) ? s.sendsNeeded : "∞"} sends per arm to separate ${pct(s.leader.post.mean)} from ${pct(s.runnerUp.post.mean)}; ` +
        `these two have ${s.leader.post.sends} and ${s.runnerUp.post.sends}.`,
      "",
      `- Channel: LinkedIn ${ci(s.channel.linkedin)} vs email ${ci(s.channel.email)}. P(LinkedIn better) ${pct(s.channel.pLinkedinBetter, 0)}: ${verdict(Math.max(s.channel.pLinkedinBetter, 1 - s.channel.pLinkedinBetter))}.`,
      `- Angle: signal-specific ${ci(s.angle.specific)} vs peer-proof ${ci(s.angle.peerProof)}. P(specific better) ${pct(s.angle.pSpecificBetter, 0)}.`,
      `- Signal: ${s.signal.map((x) => `${x.signal} ${ci(x.post)}`).join("; ")}.`,
      "",
    );
  }

  const p = a.pooled;
  const lb = a.segments.boutique.leader.arm;
  const lm = a.segments["mid-market"].leader.arm;
  lines.push(
    "## Why segments are kept apart",
    "",
    `Pooled, the top arm is \`${p.leader}\` at ${ci(p.post)}. Split: boutique ${ci(p.bySegment.boutique)}, mid-market ${ci(p.bySegment["mid-market"])} ` +
      `(P(boutique higher) ${pct(p.pBoutiqueHigher, 0)}). ` +
      (lb === lm
        ? `Both segments currently lead with \`${lb}\`. Keep them apart anyway: with this few sends, the leaders can still diverge. `
        : `The segment leaders differ: \`${lb}\` for boutique, \`${lm}\` for mid-market. `) +
      "A pooled number averages two different markets and can be wrong for both.",
    "",
  );
  return lines.join("\n");
}

export const REPORT_PATH = "reports/response";

export async function writeReport(a: Analysis, weeks: number[]): Promise<SyncResult> {
  const written = await syncPage(REPORT_PATH, {
    title: "Response report",
    content: renderReport(a, weeks),
    note: `Through week ${a.throughWeek}`,
  });
  const meta: Record<string, unknown> = {
    "through-week": a.throughWeek,
    sends: a.sends,
    replies: a.replies,
    "reply-rate": Math.round((1000 * a.replies) / Math.max(1, a.sends)) / 1000,
  };
  for (const s of SEGMENTS) {
    meta[`leader-${s}`] = a.segments[s].leader.arm;
    meta[`p-best-${s}`] = Math.round(a.segments[s].leader.pBest * 100) / 100;
    meta[`verdict-${s}`] = verdict(a.segments[s].pLeaderBeatsRunnerUp);
  }
  await patchChanged(REPORT_PATH, meta);
  return written;
}

