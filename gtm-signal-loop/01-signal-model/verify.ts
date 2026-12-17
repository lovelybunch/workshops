// Turns observations into verified signals, or into near misses with a reason.
//
//   npm run verify            # with Claude as the judge
//   REHEARSAL=1 npm run verify  # with the offline mock judge
//
// Reads every observation record from Coconut, runs the deterministic checks,
// asks the judge only about the ones that pass, checks the judge's quote,
// and writes one `signal` record per observation (verified true or false).

import { SIGNALS, type SignalKindId } from "../shared/catalog.js";
import { log, syncPage, syncRecord } from "../shared/coconut.js";
import { SPACE, TODAY, coco, providerLine } from "../shared/env.js";
import { LINK_STATUS, OBSERVATIONS } from "../shared/world.js";
import { deterministicChecks, firstFailure, judgeChecks, type Candidate, type CheckResult } from "./checks.js";
import { judge, type Verdict } from "./judge.js";

console.log(`Verifying observations in "${SPACE}" (today is ${TODAY}). ${providerLine()}\n`);

const observations = await coco().records.query(SPACE, "observation", { limit: 500, orderBy: "account" });
if (!observations.items.length) {
  console.error("No observation records found. Run `npm run seed` first.");
  process.exit(1);
}

interface Outcome {
  candidate: Candidate;
  checks: CheckResult[];
  verdict?: Verdict;
}
const outcomes: Outcome[] = [];

for (const item of observations.items) {
  const m = item.metadata ?? {};
  const page = await coco().pages.get(item.path);
  const id = item.path.split("/").pop()!;
  const candidate: Candidate = {
    id,
    account: String(m.account),
    claimedKind: String(m["claimed-kind"]),
    observedAt: (m["observed-at"] as string | undefined) ?? null,
    sourceUrl: (m["source-url"] as string | undefined) ?? null,
    author: String(m.author ?? ""),
    text: page.content.match(/```text\n([\s\S]*?)\n```/)?.[1] ?? "",
  };

  const checks = deterministicChecks(candidate, (url) => LINK_STATUS[url]);
  let verdict: Verdict | undefined;
  if (!firstFailure(checks)) {
    verdict = await judge({
      kind: candidate.claimedKind as SignalKindId,
      text: candidate.text,
      author: candidate.author,
      mockPerson: OBSERVATIONS.find((o) => o.id === id)?.mockPerson,
    });
    checks.push(...judgeChecks(candidate, verdict));
  }
  outcomes.push({ candidate, checks, verdict });
}

// Write one signal record per observation.
for (const { candidate: c, checks, verdict } of outcomes) {
  const failed = firstFailure(checks);
  const kind = SIGNALS[c.claimedKind as SignalKindId] as (typeof SIGNALS)[SignalKindId] | undefined;
  const verified = !failed;
  const evidence = verified ? verdict!.quote : null;
  const lines = [
    `# ${verified ? "Signal" : "Near miss"}: ${c.account} (${c.claimedKind})`,
    "",
    verified ? `> ${evidence}` : `**Rejected by \`${failed!.name}\`:** ${failed!.detail}`,
    "",
    `Source: ${c.sourceUrl ?? "none"} · published ${c.observedAt ?? "unknown"} · observation [${c.id}](../observations/${c.id})`,
    "",
    "## Checks",
    "",
    ...checks.map((r) => `- ${r.ok ? "✅" : "❌"} \`${r.name}\`: ${r.detail}`),
    "",
  ];
  const { page } = await syncRecord(`signals/${c.id}`, "signal", {
    title: `${verified ? "Signal" : "Near miss"}: ${c.account} ${c.claimedKind}`,
    content: lines.join("\n"),
    metadata: {
      account: c.account,
      kind: c.claimedKind,
      tier: kind?.tier ?? null,
      "observed-at": c.observedAt,
      "source-url": c.sourceUrl,
      "window-days": kind?.windowDays ?? null,
      verified,
      evidence,
      "named-owner": verified ? (verdict?.named_person ?? null) : null,
      "rejected-by": failed?.name ?? null,
      reason: failed?.detail ?? null,
      "checked-at": TODAY,
    },
  });
  log(verified ? "signal ✅" : "near miss ❌", page, verified ? c.claimedKind : `${failed!.name}`);
}

// Near misses, kept together with their reasons.
const misses = outcomes.filter((o) => firstFailure(o.checks));
const summary = await syncPage("reports/near-misses", {
  title: "Near misses",
  content: [
    "# Near misses",
    "",
    `Observations that did not become signals on ${TODAY}, and why. Fewer, stronger targets beat a padded list; these stay here, not in the target list.`,
    "",
    "| Account | Claimed | Failed check | Why |",
    "| --- | --- | --- | --- |",
    ...misses.map(({ candidate: c, checks }) => {
      const f = firstFailure(checks)!;
      return `| ${c.account} | ${c.claimedKind} | \`${f.name}\` | ${f.detail.replace(/\|/g, "/").replace(/\n/g, " ")} |`;
    }),
    "",
  ].join("\n"),
});
log("report", summary);

const verifiedCount = outcomes.length - misses.length;
console.log(`\n${verifiedCount} verified, ${misses.length} near misses out of ${outcomes.length} observations.\n`);
for (const { candidate: c, checks } of misses) {
  const f = firstFailure(checks)!;
  console.log(`  ✗ ${c.account.padEnd(20)} ${c.claimedKind.padEnd(17)} ${f.name.padEnd(15)} ${f.detail.split("\n")[0]}`);
}
console.log("\nNext: npm run score");
