// Stacked-signal scoring. Deliberately simple enough to explain in a sentence:
//
//   each distinct verified signal kind adds its tier weight (3, 2 or 1),
//   faded linearly to half as it ages through its window; two or more kinds
//   on one account multiply the total (stacked signals beat single ones).
//
// Fit is a gate, not a weight: a poor-fit account keeps its score (so you
// can see what you are walking past) but gets priority "none".

import { SIGNALS, TIER_WEIGHT, type SignalKindId } from "../shared/catalog.js";
import { TODAY, daysAgo } from "../shared/env.js";

export interface VerifiedSignal {
  kind: SignalKindId;
  observedAt: string;
  namedOwner: string | null;
}

export interface AccountScore {
  score: number;
  count: number;
  kinds: SignalKindId[];
  hasOwner: boolean;
  priority: "A" | "B" | "C" | "none";
}

export const STACK_BONUS = 0.5;

export function scoreAccount(signals: VerifiedSignal[], fit: "strong" | "ok" | "poor", today = TODAY): AccountScore {
  // Freshest signal per kind: two posts about the same pain are one signal, not two.
  const freshest = new Map<SignalKindId, VerifiedSignal>();
  for (const s of signals) {
    const seen = freshest.get(s.kind);
    if (!seen || s.observedAt > seen.observedAt) freshest.set(s.kind, s);
  }
  let base = 0;
  for (const s of freshest.values()) {
    const kind = SIGNALS[s.kind];
    const age = Math.max(0, daysAgo(s.observedAt, today));
    base += TIER_WEIGHT[kind.tier] * (1 - 0.5 * Math.min(1, age / kind.windowDays));
  }
  const kinds = [...freshest.keys()].sort();
  const score = Math.round(base * (1 + STACK_BONUS * Math.max(0, kinds.length - 1)) * 100) / 100;
  const hasOwner = signals.some((s) => s.namedOwner);

  let priority: AccountScore["priority"] = "none";
  if (fit !== "poor" && score > 0) priority = score >= 5 && hasOwner ? "A" : score >= 2 ? "B" : "C";
  return { score, count: signals.length, kinds, hasOwner, priority };
}
