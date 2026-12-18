// Verification as a pipeline of checks. The cheap deterministic ones run
// first; the model is only asked about observations that pass all of them,
// and its answer is itself checked (the quote must really be in the text).
// The first check that fails is the reason a near miss is kept.

import { PROXIES, SIGNALS, type SignalKindId } from "../shared/catalog.js";
import { TODAY, daysAgo } from "../shared/env.js";
import type { Verdict } from "./judge.js";

export interface Candidate {
  id: string;
  account: string;
  claimedKind: string;
  observedAt: string | null;
  sourceUrl: string | null;
  author: string;
  text: string;
}

export type CheckName =
  | "not-a-proxy"
  | "known-kind"
  | "source-present"
  | "source-live"
  | "date-present"
  | "in-window"
  | "phrase"
  | "judge"
  | "quote-verbatim"
  | "person-in-text";

export interface CheckResult {
  name: CheckName;
  ok: boolean;
  detail: string;
}

/** The deterministic gate. `linkStatus` stands in for an HTTP check. */
export function deterministicChecks(c: Candidate, linkStatus: (url: string) => number | undefined, today = TODAY): CheckResult[] {
  const results: CheckResult[] = [];
  const push = (name: CheckName, ok: boolean, detail: string) => {
    results.push({ name, ok, detail });
    return ok;
  };

  if (!push("not-a-proxy", !(c.claimedKind in PROXIES), PROXIES[c.claimedKind] ?? "Not a firmographic proxy.")) return results;
  if (!push("known-kind", c.claimedKind in SIGNALS, c.claimedKind in SIGNALS ? "Known signal kind." : `Unknown kind "${c.claimedKind}".`)) return results;
  const kind = SIGNALS[c.claimedKind as SignalKindId];

  if (!push("source-present", Boolean(c.sourceUrl), c.sourceUrl ? c.sourceUrl : "No source link. A screenshot is not a source.")) return results;
  const status = linkStatus(c.sourceUrl!);
  if (!push("source-live", status === 200, status === 200 ? "Link resolves." : `Link check returned ${status ?? "nothing"}.`)) return results;

  if (!push("date-present", Boolean(c.observedAt), c.observedAt ? c.observedAt : "No date recorded. We never invent one.")) return results;
  const age = daysAgo(c.observedAt!, today);
  const inWindow = age >= 0 && age <= kind.windowDays;
  if (!push("in-window", inWindow, `${age} days old, window ${kind.windowDays} days.${age < 0 ? " Dated in the future." : ""}`)) return results;

  const missing = kind.requires.filter((re) => !re.test(c.text));
  push("phrase", missing.length === 0, missing.length ? `Missing ${missing.map(String).join(", ")}.` : "Required phrases present.");
  return results;
}

/** Checks on the judge's answer: the model says yes, and its quote is real. */
export function judgeChecks(c: Candidate, v: Verdict): CheckResult[] {
  const results: CheckResult[] = [{ name: "judge", ok: v.is_signal, detail: v.reason }];
  if (!v.is_signal) return results;
  const verbatim = v.quote.length > 0 && c.text.includes(v.quote);
  results.push({ name: "quote-verbatim", ok: verbatim, detail: verbatim ? "Quote found in the source text." : `Quote not in the text: "${v.quote}"` });
  if (!verbatim) return results;
  if (v.named_person) {
    const found = `${c.text}\n${c.author}`.includes(v.named_person);
    results.push({
      name: "person-in-text",
      ok: found,
      detail: found ? `${v.named_person} is named in the source.` : `${v.named_person} does not appear in the source.`,
    });
  }
  return results;
}

export function firstFailure(results: CheckResult[]): CheckResult | undefined {
  return results.find((r) => !r.ok);
}
