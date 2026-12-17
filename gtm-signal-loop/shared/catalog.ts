// The vocabulary of the loop: what counts as a signal, which angles and
// channels exist, and how size maps to voice. Exercises 01 to 04 all read it.

// --- Signals -------------------------------------------------------------------

/**
 * A signal is evidence that the prospect has the problem now. Each kind has a
 * tier (how strong the evidence is), a freshness window, and phrases its
 * source text must contain before a judge even looks at it.
 */
export interface SignalKind {
  label: string;
  tier: 1 | 2 | 3;
  windowDays: number;
  /** Every pattern must match somewhere in the text (cheap, deterministic gate). */
  requires: RegExp[];
  /** Does this kind of evidence come with a person who owns the problem? */
  impliesOwner: boolean;
  /** What the judge is asked to confirm. */
  definition: string;
}

const LEADER = /head of (ai|data|data (and|&) ai|ai (and|&) data|artificial intelligence)/i;

export const SIGNALS = {
  "leader-hired": {
    label: "Head of AI / Data hired",
    tier: 1,
    windowDays: 60,
    requires: [LEADER, /\b(joined|joins|joining|appointed|welcome|welcomes|hired|named|starts)\b/i],
    impliesOwner: true,
    definition:
      "The company has hired or appointed a Head of AI or Head of Data. A named person now holds that role. " +
      "Someone has a mandate, and scattered context is the first wall they hit.",
  },
  "leader-opening": {
    label: "Hiring a Head of AI / Data",
    tier: 2,
    windowDays: 60,
    requires: [LEADER, /\b(hiring|seeking|looking for|apply|role|position|vacancy|recruiting)\b/i],
    impliesOwner: false,
    definition:
      "The company is recruiting for a Head of AI or Head of Data as the role being advertised. " +
      "A mention of such a person elsewhere in an unrelated job ad does not count.",
  },
  "pain-post": {
    label: "Leader posts about scattered context",
    tier: 1,
    windowDays: 30,
    requires: [/\b(can't find|cannot find|couldn't find|scattered|re-?find|buried|lost in|where .{0,40} lives|tribal knowledge|ask around)\b/i],
    impliesOwner: true,
    definition:
      "A leader at the company says, in their own words, that their team struggles to find or reuse " +
      "internal knowledge (memos, decisions, past work).",
  },
  "ai-initiative": {
    label: "AI programme announced",
    tier: 2,
    windowDays: 90,
    requires: [/\b(ai|assistant|copilot|llm|language model)\b/i, /\b(launch|launches|launched|programme|program|initiative|pilot|rollout|rolling out)\b/i],
    impliesOwner: false,
    definition: "The company publicly announced an internal AI programme, pilot or rollout.",
  },
} as const satisfies Record<string, SignalKind>;

export type SignalKindId = keyof typeof SIGNALS;
export const SIGNAL_IDS = Object.keys(SIGNALS) as SignalKindId[];

/**
 * Things scrapers love that are not signals: they describe the company, not
 * the problem. The verifier rejects them before any model is called.
 */
export const PROXIES: Record<string, string> = {
  "funding-round": "Firmographic proxy: raising money says nothing about scattered context.",
  "headcount-growth": "Firmographic proxy: growing headcount is a size fact, not evidence of the problem.",
  "new-office": "Firmographic proxy: a new office is not evidence of the problem.",
};

export const TIER_WEIGHT = { 1: 3, 2: 2, 3: 1 } as const;

// --- Segments and voice --------------------------------------------------------

/**
 * Size decides framing even when the signal decides priority. Small firms are
 * run by partners who buy on outcomes; larger ones have practitioners who
 * buy on how it works. Each segment's numbers are tracked on their own.
 */
export const SEGMENTS = ["boutique", "mid-market"] as const;
export type Segment = (typeof SEGMENTS)[number];

export const FRAMING: Record<Segment, "partner" | "practitioner"> = {
  boutique: "partner",
  "mid-market": "practitioner",
};

export function segmentFor(headcount: number): Segment {
  return headcount < 150 ? "boutique" : "mid-market";
}

// --- Outreach arms -------------------------------------------------------------

/** Signals we write outreach for. ai-initiative is a stacking signal only. */
export const OUTREACH_SIGNALS = ["leader-hired", "leader-opening", "pain-post"] as const;
export type OutreachSignal = (typeof OUTREACH_SIGNALS)[number];

export const ANGLES = {
  mandate: "Their new leader's first 90 days: where does the firm's knowledge actually live?",
  inherit: "While they hire: what the new leader will inherit on day one.",
  echo: "Reflect their own words about the problem back, then add one useful observation.",
  "peer-proof": "How a firm like theirs consolidated scattered context (no names, just the pattern).",
} as const;
export type Angle = keyof typeof ANGLES;

/** Which angles make sense for which signal. peer-proof works anywhere. */
export const ANGLES_FOR = {
  "leader-hired": ["mandate", "peer-proof"],
  "leader-opening": ["inherit", "peer-proof"],
  "pain-post": ["echo", "peer-proof"],
} as const satisfies Record<OutreachSignal, readonly Angle[]>;

export const CHANNELS = ["email", "linkedin"] as const;
export type Channel = (typeof CHANNELS)[number];

/** An arm is one combination you can choose: `pain-post:echo:linkedin`. */
export type Arm = { [S in OutreachSignal]: `${S}:${(typeof ANGLES_FOR)[S][number]}:${Channel}` }[OutreachSignal];

export function armId(signal: OutreachSignal, angle: Angle, channel: Channel): Arm {
  const arm = `${signal}:${angle}:${channel}`;
  if (!(ANGLES_FOR[signal] as readonly Angle[]).includes(angle)) throw new Error(`No such arm: ${arm}`);
  return arm as Arm;
}

export function parseArm(arm: Arm): { signal: OutreachSignal; angle: Angle; channel: Channel } {
  const [signal, angle, channel] = arm.split(":") as [OutreachSignal, Angle, Channel];
  return { signal, angle, channel };
}

export function armsFor(signal: OutreachSignal): Arm[] {
  return ANGLES_FOR[signal].flatMap((angle) => CHANNELS.map((channel) => armId(signal, angle, channel)));
}

export const ALL_ARMS: Arm[] = OUTREACH_SIGNALS.flatMap(armsFor);

export function isOutreachSignal(kind: string): kind is OutreachSignal {
  return (OUTREACH_SIGNALS as readonly string[]).includes(kind);
}

// --- Guardrails on copy --------------------------------------------------------

/**
 * The first message after a connect carries no ask. This finds one if it is
 * there: a question to the reader, or a request for time.
 */
export function findAsk(text: string): string | null {
  const patterns = [
    /\?/,
    /\b(call|chat|meeting|calendar|demo|book|catch up|hop on|jump on|15 minutes|20 minutes|30 minutes|free (this|next)|available)\b/i,
  ];
  for (const p of patterns) {
    const m = text.match(p);
    if (m) return m[0];
  }
  return null;
}
