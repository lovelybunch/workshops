// A send-and-reply simulator with a hidden truth, so the loop has something
// to be right or wrong about. In real life you never see TRUE_RATES: you see
// replies, a handful a week. Exercises 03 and 04 must work out what is in
// this table from those replies alone, and you can check how well they did.
//
// Everything is seeded. A reply is decided by (seed, week, prospect, arm),
// so two policies that send the same prospect the same arm get the same
// answer: comparisons between policies are not luck of the draw.

import { ALL_ARMS, ANGLES_FOR, CHANNELS, OUTREACH_SIGNALS, SEGMENTS, armId, armsFor, parseArm, type Arm, type OutreachSignal, type Segment } from "./catalog.js";
import { SEED } from "./env.js";
import { betaSample, rngFor, shuffle, weighted, type Rng } from "./rng.js";
import { REPLY_PRIOR, type Counts } from "./stats.js";

/**
 * THE HIDDEN TRUTH. Don't peek until you have run 03 and 04.
 *
 * Built so that the pooled numbers mislead: pain-post:echo:linkedin wins
 * among boutique partners, leader-hired:mandate:linkedin wins in the
 * mid-market, and averaged together they look like a coin toss. Vacant
 * roles (leader-opening) reply least: nobody owns the problem yet.
 */
export const TRUE_RATES: Record<Segment, Record<Arm, number>> = {
  boutique: {
    "leader-hired:mandate:email": 0.1,
    "leader-hired:mandate:linkedin": 0.14,
    "leader-hired:peer-proof:email": 0.18,
    "leader-hired:peer-proof:linkedin": 0.12,
    "leader-opening:inherit:email": 0.05,
    "leader-opening:inherit:linkedin": 0.06,
    "leader-opening:peer-proof:email": 0.07,
    "leader-opening:peer-proof:linkedin": 0.04,
    "pain-post:echo:email": 0.22,
    "pain-post:echo:linkedin": 0.32,
    "pain-post:peer-proof:email": 0.12,
    "pain-post:peer-proof:linkedin": 0.09,
  },
  "mid-market": {
    "leader-hired:mandate:email": 0.14,
    "leader-hired:mandate:linkedin": 0.3,
    "leader-hired:peer-proof:email": 0.08,
    "leader-hired:peer-proof:linkedin": 0.09,
    "leader-opening:inherit:email": 0.07,
    "leader-opening:inherit:linkedin": 0.11,
    "leader-opening:peer-proof:email": 0.04,
    "leader-opening:peer-proof:linkedin": 0.05,
    "pain-post:echo:email": 0.12,
    "pain-post:echo:linkedin": 0.15,
    "pain-post:peer-proof:email": 0.06,
    "pain-post:peer-proof:linkedin": 0.07,
  },
};

// --- The world each week -------------------------------------------------------

export const SIM = {
  /** Synthetic prospect accounts in the market. */
  universe: 600,
  /** Accounts that show a fresh, verified signal in a given week. */
  poolPerWeek: 150,
  /** Drafts a two-person team can review and send in a week. */
  capacity: 80,
  /** The share of drafts the human reviewer approves (the rest are fixed or binned). */
  approvalRate: 0.92,
  /** An account touched in the last N weeks is left alone. */
  cooldownWeeks: 4,
};

const SIGNAL_MIX: Record<OutreachSignal, number> = { "leader-hired": 0.3, "leader-opening": 0.35, "pain-post": 0.35 };

export interface Prospect {
  id: string;
  segment: Segment;
  signal: OutreachSignal;
}

function segmentOf(id: string): Segment {
  return rngFor(SEED, "segment", id)() < 0.5 ? "boutique" : "mid-market";
}

/** This week's prospects: accounts with a fresh signal. */
export function prospectPool(week: number): Prospect[] {
  const rng = rngFor(SEED, "pool", week);
  const ids = shuffle(
    rng,
    Array.from({ length: SIM.universe }, (_, i) => `p-${String(i + 1).padStart(4, "0")}`),
  ).slice(0, SIM.poolPerWeek);
  return ids.map((id) => ({ id, segment: segmentOf(id), signal: weighted(rng, SIGNAL_MIX) }));
}

// --- Drafts, review, replies ---------------------------------------------------

export interface Draft {
  prospect: Prospect;
  arm: Arm;
}

/** One row of the ledger: [prospect, segment, arm, approved 0/1, replied 0/1]. */
export type SendRow = [string, Segment, Arm, 0 | 1, 0 | 1];

/**
 * The human step, simulated: a reviewer approves most drafts, and only
 * approved drafts go out. Then the market answers.
 */
export function reviewAndSend(week: number, drafts: Draft[]): SendRow[] {
  return drafts.map(({ prospect, arm }) => {
    const approved = rngFor(SEED, "review", week, prospect.id)() < SIM.approvalRate;
    const replied = approved && rngFor(SEED, "reply", week, prospect.id, arm)() < TRUE_RATES[prospect.segment][arm];
    return [prospect.id, prospect.segment, arm, approved ? 1 : 0, replied ? 1 : 0];
  });
}

/** Expected reply rate of a set of drafts, from the hidden truth. */
export function expectedRate(drafts: Draft[]): number {
  if (!drafts.length) return 0;
  return drafts.reduce((s, d) => s + TRUE_RATES[d.prospect.segment][d.arm], 0) / drafts.length;
}

// --- Posteriors from the ledger ------------------------------------------------

export type CountsBySegment = Record<Segment, Record<Arm, Counts>>;

export function emptyCounts(): CountsBySegment {
  const one = () => Object.fromEntries(ALL_ARMS.map((a) => [a, { sends: 0, replies: 0 }])) as Record<Arm, Counts>;
  return { boutique: one(), "mid-market": one() };
}

/** Only approved drafts were sent, so only they count. */
export function addRows(counts: CountsBySegment, rows: SendRow[]): CountsBySegment {
  for (const [, segment, arm, approved, replied] of rows) {
    if (!approved) continue;
    counts[segment][arm].sends++;
    counts[segment][arm].replies += replied;
  }
  return counts;
}

// --- Policies --------------------------------------------------------------------

/** A/B-style even split: random prospects, a random eligible arm for each. */
export function evenSplit(week: number, pool: Prospect[], capacity = SIM.capacity): Draft[] {
  const rng = rngFor(SEED, "even", week);
  return shuffle(rng, pool)
    .slice(0, capacity)
    .map((prospect) => ({ prospect, arm: pickArm(rng, prospect.signal) }));
}

function pickArm(rng: Rng, signal: OutreachSignal): Arm {
  const angles = ANGLES_FOR[signal];
  const angle = angles[Math.floor(rng() * angles.length)]!;
  const channel = CHANNELS[Math.floor(rng() * CHANNELS.length)]!;
  return armId(signal, angle, channel);
}

export interface ThompsonOptions {
  capacity?: number;
  /** Arms with fewer sends than this get one draft a week, whatever the posterior says. */
  minSends?: number;
  /** The floor never takes more than this share of capacity. */
  maxFloorShare?: number;
  /** Prospects touched recently, skipped this week (the per-account cap). */
  cooldown?: Set<string>;
}

/**
 * Batch Thompson sampling. For each draft slot, draw one plausible reply
 * rate per (segment, arm) from its posterior and give the slot to the
 * highest draw that still has an eligible prospect. Arms we are unsure
 * about sometimes draw high, so they keep getting tried; arms that are
 * clearly worse stop being drawn. Guardrails come first:
 *
 *   - per-account cap: one draft per account per week, none in cooldown
 *   - exploration floor: an arm with under 20 sends gets a draft every week,
 *     whatever the posterior says, so no arm is written off on a handful
 *     of unlucky sends
 *   - never auto-send: the output is a list of drafts for review
 */
export function thompson(week: number, pool: Prospect[], counts: CountsBySegment, options: ThompsonOptions = {}): Draft[] {
  const capacity = options.capacity ?? SIM.capacity;
  const minSends = options.minSends ?? 20;
  const maxFloor = Math.floor(capacity * (options.maxFloorShare ?? 0.1));
  const rng = rngFor(SEED, "thompson", week);

  // Buckets of eligible prospects by (segment, signal), in a seeded order.
  const buckets = new Map<string, Prospect[]>();
  for (const p of shuffle(rng, pool)) {
    if (options.cooldown?.has(p.id)) continue;
    const key = `${p.segment}|${p.signal}`;
    buckets.set(key, [...(buckets.get(key) ?? []), p]);
  }
  const take = (segment: Segment, signal: OutreachSignal) => buckets.get(`${segment}|${signal}`)?.shift();

  const drafts: Draft[] = [];

  // 1. Exploration floor: arms with too little evidence get a draft each,
  //    in a seeded random order, up to a share of capacity.
  let floorUsed = 0;
  const cells = shuffle(
    rng,
    SEGMENTS.flatMap((segment) => ALL_ARMS.map((arm) => ({ segment, arm }))),
  ).filter(({ segment, arm }) => counts[segment][arm].sends < minSends);
  for (const { segment, arm } of cells) {
    if (floorUsed >= maxFloor || drafts.length >= capacity) break;
    const prospect = take(segment, parseArm(arm).signal);
    if (!prospect) continue;
    drafts.push({ prospect, arm });
    floorUsed++;
  }

  // 2. Thompson for the rest.
  while (drafts.length < capacity) {
    let best: { segment: Segment; arm: Arm; draw: number } | undefined;
    for (const segment of SEGMENTS) {
      for (const signal of OUTREACH_SIGNALS) {
        if (!buckets.get(`${segment}|${signal}`)?.length) continue;
        for (const arm of armsFor(signal)) {
          const c = counts[segment][arm];
          const draw = betaSample(rng, REPLY_PRIOR.a + c.replies, REPLY_PRIOR.b + c.sends - c.replies);
          if (!best || draw > best.draw) best = { segment, arm, draw };
        }
      }
    }
    if (!best) break; // pool exhausted
    const signal = best.arm.split(":")[0] as OutreachSignal;
    drafts.push({ prospect: take(best.segment, signal)!, arm: best.arm });
  }
  return drafts;
}

/** The best any policy could do this week, if it knew TRUE_RATES. A yardstick, not a policy. */
export function oracle(pool: Prospect[], capacity = SIM.capacity): Draft[] {
  return pool
    .map((prospect) => {
      const arm = armsFor(prospect.signal).sort((a, b) => TRUE_RATES[prospect.segment][b] - TRUE_RATES[prospect.segment][a])[0]!;
      return { prospect, arm };
    })
    .sort((a, b) => TRUE_RATES[b.prospect.segment][b.arm] - TRUE_RATES[a.prospect.segment][a.arm])
    .slice(0, capacity);
}

/** Share of drafts per arm in a segment (what the playbook records). */
export function shares(drafts: Draft[], segment: Segment): Record<Arm, number> {
  const inSeg = drafts.filter((d) => d.prospect.segment === segment);
  const out = Object.fromEntries(ALL_ARMS.map((a) => [a, 0])) as Record<Arm, number>;
  for (const d of inSeg) out[d.arm] += 1 / (inSeg.length || 1);
  return out;
}
