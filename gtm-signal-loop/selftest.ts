// Offline checks: no Coconut, no Claude, no network. The statistics are
// tested against values you can derive by hand, so you can trust the
// report before you trust the loop.
//
//   npm run selftest

import { deterministicChecks, firstFailure, judgeChecks } from "./01-signal-model/checks.js";
import { mockJudge } from "./01-signal-model/judge.js";
import { scoreAccount } from "./01-signal-model/scoring.js";
import { draftFlags, mockDraft } from "./02-outreach-strategy/drafter.js";
import { ALL_ARMS, armsFor, findAsk, parseArm, type SignalKindId } from "./shared/catalog.js";
import { sameJson } from "./shared/coconut.js";
import { renderPlaybook, evenPlaybook, teamNotes } from "./shared/playbook.js";
import { betaSample, rngFor } from "./shared/rng.js";
import { SIM, addRows, emptyCounts, prospectPool, reviewAndSend, thompson } from "./shared/sim.js";
import { betaCdf, betaQuantile, lgamma, normalQuantile, posterior, probBest, probGreater, sendsPerArm } from "./shared/stats.js";
import { LINK_STATUS, OBSERVATIONS, observedAt } from "./shared/world.js";

let failures = 0;
let passes = 0;
function check(name: string, ok: boolean, detail = ""): void {
  if (ok) passes++;
  else failures++;
  console.log(`${ok ? "  ok  " : "  FAIL"} ${name}${detail ? `  (${detail})` : ""}`);
}
const near = (a: number, b: number, tol: number) => Math.abs(a - b) <= tol;

console.log("Statistics");
check("lgamma(5) = ln 24", near(lgamma(5), Math.log(24), 1e-12));
check("lgamma(0.5) = ln √π", near(lgamma(0.5), 0.5 * Math.log(Math.PI), 1e-12));
check("Beta(2,2) CDF at 0.5 = 0.5", near(betaCdf(0.5, 2, 2), 0.5, 1e-12));
// I_x(2,3) = Σ_{j=2..4} C(4,j) x^j (1-x)^(4-j); at x = 0.3 that is 0.2646 + 0.0756 + 0.0081.
check("Beta(2,3) CDF at 0.3 = 0.3483", near(betaCdf(0.3, 2, 3), 0.3483, 1e-10));
check("Beta(1,1) quantile is the identity", near(betaQuantile(0.025, 1, 1), 0.025, 1e-9));
check("Beta(3,1) median = 0.5^(1/3)", near(betaQuantile(0.5, 3, 1), Math.cbrt(0.5), 1e-9));
check("z(0.975) = 1.959964", near(normalQuantile(0.975), 1.959964, 1e-6));
check("z(0.5) = 0", near(normalQuantile(0.5), 0, 1e-9));
const p = posterior({ sends: 10, replies: 3 });
check("posterior(3/10) is Beta(4, 8), mean 1/3", p.a === 4 && p.b === 8 && near(p.mean, 1 / 3, 1e-12));
check("credible interval brackets the mean", p.lo < p.mean && p.mean < p.hi && near(betaCdf(p.hi, 4, 8) - betaCdf(p.lo, 4, 8), 0.95, 1e-6));
check("P(Beta(1,1) > Beta(1,1)) = 1/2", near(probGreater({ a: 1, b: 1 }, { a: 1, b: 1 }), 0.5, 1e-12));
check("P(Beta(2,1) > Beta(1,1)) = 2/3", near(probGreater({ a: 2, b: 1 }, { a: 1, b: 1 }), 2 / 3, 1e-12));
const x = { a: 13, b: 60 };
const y = { a: 7, b: 70 };
check("P(X>Y) + P(Y>X) = 1", near(probGreater(x, y) + probGreater(y, x), 1, 1e-9));
const mc = (() => {
  const rng = rngFor("selftest", "mc");
  let wins = 0;
  for (let i = 0; i < 100_000; i++) if (betaSample(rng, x.a, x.b) > betaSample(rng, y.a, y.b)) wins++;
  return wins / 100_000;
})();
check("closed-form P(X>Y) matches Monte Carlo", near(probGreater(x, y), mc, 0.006), `${probGreater(x, y).toFixed(4)} vs ${mc.toFixed(4)}`);
const pb = probBest(rngFor("selftest", "best"), { a: { a: 20, b: 80 }, b: { a: 10, b: 90 }, c: { a: 1, b: 1 } });
check("P(best) sums to 1", near(pb.a + pb.b + pb.c, 1, 1e-9));
check("10% vs 15% needs about 686 sends per arm", sendsPerArm(0.1, 0.15) === 686, String(sendsPerArm(0.1, 0.15)));
check("identical rates need infinite sends", sendsPerArm(0.2, 0.2) === Infinity);

console.log("\nRandomness");
const r1 = rngFor("seed", 1);
const r2 = rngFor("seed", 1);
check("same seed, same stream", [r1(), r1(), r1()].join() === [r2(), r2(), r2()].join());
const rb = rngFor("selftest", "beta");
const draws = Array.from({ length: 50_000 }, () => betaSample(rb, 3, 7));
check("Beta(3,7) samples average 0.3", near(draws.reduce((s, d) => s + d, 0) / draws.length, 0.3, 0.005));
const rs = rngFor("selftest", "small-shape");
const small = Array.from({ length: 50_000 }, () => betaSample(rs, 0.5, 0.5));
check("Beta(0.5,0.5) samples average 0.5", near(small.reduce((s, d) => s + d, 0) / small.length, 0.5, 0.01));

console.log("\nVerification (deterministic checks + mock judge)");
const expected: Record<string, string> = {
  "prc-hire": "verified", "prc-post": "verified", "ll-job": "verified", "ll-news": "verified", "cka-post": "verified",
  "mbp-hire": "in-window", "df-job": "judge", "th-hire": "verified", "ri-growth": "not-a-proxy", "ri-ai": "verified",
  "sl-job": "verified", "hh-post": "source-live", "bv-fund": "not-a-proxy", "se-hire": "verified", "se-ai": "verified",
  "ff-hire": "verified", "tct-post": "source-present", "tct-ai": "verified", "mm-hire": "date-present",
};
for (const o of OBSERVATIONS) {
  const c = { id: o.id, account: o.account, claimedKind: o.claimedKind, observedAt: observedAt(o), sourceUrl: o.sourceUrl, author: o.author, text: o.text };
  const results = deterministicChecks(c, (u) => LINK_STATUS[u]);
  if (!firstFailure(results)) {
    results.push(...judgeChecks(c, mockJudge({ kind: o.claimedKind as SignalKindId, text: o.text, author: o.author, mockPerson: o.mockPerson })));
  }
  const got = firstFailure(results)?.name ?? "verified";
  check(`${o.id} → ${expected[o.id]}`, got === expected[o.id], got);
}
const fake = { id: "x", account: "x", claimedKind: "leader-hired", observedAt: "2026-12-01", sourceUrl: "u", author: "Someone", text: "Acme hired Pat Lee as Head of AI." };
check(
  "a judge quote that is not in the text is rejected",
  firstFailure(judgeChecks(fake, { is_signal: true, quote: "Acme hired Pat Lee as Head of Data.", named_person: null, reason: "" }))?.name === "quote-verbatim",
);
check(
  "a judge-invented person is rejected",
  firstFailure(judgeChecks(fake, { is_signal: true, quote: "Acme hired Pat Lee as Head of AI.", named_person: "Sam Reyes", reason: "" }))?.name === "person-in-text",
);

console.log("\nScoring");
const palm = scoreAccount(
  [
    { kind: "leader-hired", observedAt: "2026-11-23", namedOwner: "Ines Varela" },
    { kind: "pain-post", observedAt: "2026-12-05", namedOwner: "Tomas Albright" },
  ],
  "strong",
  "2026-12-14",
);
check("two fresh tier-1 signals stack to 7.54, priority A", palm.score === 7.54 && palm.priority === "A", `${palm.score} ${palm.priority}`);
const vacant = scoreAccount([{ kind: "leader-opening", observedAt: "2026-11-30", namedOwner: null }, { kind: "ai-initiative", observedAt: "2026-11-11", namedOwner: null }], "strong", "2026-12-14");
check("stacked but vacant caps at B", vacant.priority === "B", `${vacant.score} ${vacant.priority}`);
check("poor fit keeps its score but gets no priority", scoreAccount([{ kind: "leader-hired", observedAt: "2026-11-26", namedOwner: "J" }], "poor", "2026-12-14").priority === "none");
const dup = scoreAccount([{ kind: "pain-post", observedAt: "2026-12-10", namedOwner: "A" }, { kind: "pain-post", observedAt: "2026-12-01", namedOwner: "A" }], "strong", "2026-12-14");
check("two posts of the same kind count once", dup.kinds.length === 1 && dup.score === 2.8, String(dup.score));

console.log("\nDraft guardrails");
const brief = {
  accountName: "Palm Ridge Capital", industry: "investment management", segment: "boutique", framing: "partner" as const,
  signal: "pain-post" as const, evidence: "We still re-find it by asking around.", namedOwner: "Tomas Albright",
  angle: "echo" as const, channel: "linkedin" as const, playbook: "",
};
check("mock LinkedIn draft passes every rule", draftFlags(brief, mockDraft(brief)).length === 0, draftFlags(brief, mockDraft(brief)).join("; "));
check("an ask in a first LinkedIn message is flagged", draftFlags(brief, { subject: null, body: "Free for a quick call next week", cited_span: brief.evidence }).some((f) => f.includes("ask")));
check("a paraphrased citation is flagged", draftFlags(brief, { subject: null, body: "Hello.", cited_span: "You re-find things by asking." }).some((f) => f.includes("verbatim")));
check("findAsk sees a question mark", findAsk("Does this resonate?") === "?");
check("findAsk leaves a plain statement alone", findAsk("No pitch here. Thought this might be useful.") === null);

console.log("\nSimulator and Thompson sampling");
const pool = prospectPool(5);
check("prospect pool is deterministic", JSON.stringify(pool) === JSON.stringify(prospectPool(5)));
const cooldown = new Set(pool.slice(0, 40).map((q) => q.id));
const counts = emptyCounts();
const drafts = thompson(5, pool, counts, { cooldown });
check(`at most ${SIM.capacity} drafts`, drafts.length <= SIM.capacity, String(drafts.length));
check("one draft per account", new Set(drafts.map((d) => d.prospect.id)).size === drafts.length);
check("cooldown accounts are skipped", drafts.every((d) => !cooldown.has(d.prospect.id)));
check("every arm fits its prospect's signal", drafts.every((d) => (armsFor(d.prospect.signal) as string[]).includes(d.arm)));
check("same week, same history, same drafts", JSON.stringify(drafts) === JSON.stringify(thompson(5, pool, emptyCounts(), { cooldown })));
const rows = reviewAndSend(5, drafts);
check("review and replies are deterministic", JSON.stringify(rows) === JSON.stringify(reviewAndSend(5, drafts)));
check("unapproved drafts never get replies", rows.every((r) => r[3] === 1 || r[4] === 0));
const learned = addRows(emptyCounts(), rows);
const total = Object.values(learned).flatMap((s) => Object.values(s)).reduce((n, c) => n + c.sends, 0);
check("only approved drafts count as sends", total === rows.filter((r) => r[3]).length);
// A clear winner gets most of the slots once the evidence is in.
const skewed = emptyCounts();
for (const arm of ALL_ARMS) for (const seg of ["boutique", "mid-market"] as const) skewed[seg][arm] = { sends: 60, replies: 3 };
skewed["mid-market"]["leader-hired:mandate:linkedin"] = { sends: 60, replies: 20 };
const exploit = thompson(6, prospectPool(6), skewed);
const midHired = exploit.filter((d) => d.prospect.segment === "mid-market" && d.prospect.signal === "leader-hired");
check(
  "with a clear winner, its prospects get the winning arm",
  midHired.filter((d) => d.arm === "leader-hired:mandate:linkedin").length >= 0.8 * midHired.length,
  `${midHired.filter((d) => d.arm === "leader-hired:mandate:linkedin").length}/${midHired.length}`,
);
check("arm ids round-trip", ALL_ARMS.every((a) => `${parseArm(a).signal}:${parseArm(a).angle}:${parseArm(a).channel}` === a));

console.log("\nPlaybook and helpers");
const page = renderPlaybook(evenPlaybook(), "- Kai: keep the cap.");
check("team notes survive a rewrite", teamNotes(page) === "- Kai: keep the cap.");
check("rendered playbook lists all 12 arms per segment", (page.match(/\| `[a-z-]+:[a-z-]+:(email|linkedin)` \|/g) ?? []).length === 24);
check("metadata comparison ignores key order", sameJson({ a: 1, b: [1, { c: 2, d: 3 }] }, { b: [1, { d: 3, c: 2 }], a: 1 }));

console.log(`\n${passes} passed, ${failures} failed`);
process.exit(failures ? 1 : 0);
