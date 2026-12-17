// Exercise 04, step 2: replay every case against two policy versions and land
// a scorecard.
//
//   npm run evals:replay -- --mock                  # baseline: the version each case failed under; candidate: the latest
//   npm run evals:replay -- --mock --candidate 3    # pin the candidate version
//   npm run evals:replay -- --repeat 3              # real Claude: run each case 3 times, report the pass rate
//   npm run evals:replay -- --mock --ci             # exit 1 if the candidate fails any case
//
// Replays run against a fresh in-memory hotel with the scripted front desk:
// nothing real is booked or refunded. Their spans are tagged
// hammock.run.kind=eval, so the flight recorder never lands them as runs.

import { scriptedFrontDesk } from "../shared/approver.js";
import { runConcierge } from "../shared/agent.js";
import { coco, flagValue, hasFlag, REHEARSAL, SPACE } from "../shared/env.js";
import { upsertIfChanged } from "../shared/pages.js";
import { loadPolicy, POLICY_PATH, type Policy } from "../shared/policy.js";
import { pickModel } from "../shared/runner.js";
import { exportersFromEnv, startTracing } from "../shared/telemetry.js";
import { checkConstraint, describeConstraint, lineDiff, type EvalCase } from "./cases.js";
import { loadSuite, SUITE_PATH } from "./suite.js";

const client = coco();
const repeat = Number(flagValue("--repeat") ?? 1);
const suite = await loadSuite(client, SPACE);
if (suite.cases.length === 0) {
  console.log(`No cases in ${SPACE}/${SUITE_PATH}. Run npm run evals:build first.`);
  process.exit(0);
}

// Replays make no records. Set TRACE_EXPORTERS=tree (or otlp) to watch them anyway.
const tracing = startTracing({ exporters: exportersFromEnv([]) });
const model = pickModel();

const policies = new Map<number, Policy>();
async function policyAt(version?: number): Promise<Policy> {
  const p = await loadPolicy(client, SPACE, version);
  policies.set(p.version, p);
  return p;
}
const candidate = await policyAt(flagValue("--candidate") ? Number(flagValue("--candidate")) : undefined);
const baselineOverride = flagValue("--baseline") ? Number(flagValue("--baseline")) : undefined;

interface Score {
  passes: number[]; // per constraint, passes out of `repeat`
  details: string[]; // per constraint, detail of the last attempt
}

async function score(c: EvalCase, policy: Policy): Promise<Score> {
  const passes = c.constraints.map(() => 0);
  const details = c.constraints.map(() => "");
  for (let i = 0; i < repeat; i++) {
    const run = await runConcierge({
      request: c.input,
      model,
      policy,
      approver: scriptedFrontDesk,
      captureContent: false,
      kind: "eval",
    });
    c.constraints.forEach((k, j) => {
      const r = checkConstraint(k, run);
      if (r.pass) passes[j]!++;
      details[j] = r.detail;
    });
  }
  return { passes, details };
}

const cell = (p: number) => (repeat === 1 ? (p === 1 ? "pass" : "**FAIL**") : `${p}/${repeat}`);
const change = (b: number, a: number) =>
  b === a ? (a === repeat ? "still passing" : "still failing") : a > b ? "fixed" : "**regressed**";

console.log(`Model: ${model.label}. Candidate: ${POLICY_PATH} v${candidate.version} (prompt ${candidate.promptVersion}).\n`);
const rows: string[] = [];
let baselineOk = 0;
let candidateOk = 0;
let total = 0;
const baselineVersions = new Set<number>();
for (const c of suite.cases) {
  const baseline = policies.get(baselineOverride ?? c.source.policyVersion) ?? (await policyAt(baselineOverride ?? c.source.policyVersion));
  baselineVersions.add(baseline.version);
  const [before, after] = [await score(c, baseline), await score(c, candidate)];
  console.log(`${c.id}  "${c.input}"`);
  c.constraints.forEach((k, j) => {
    const b = before.passes[j]!;
    const a = after.passes[j]!;
    total++;
    if (b === repeat) baselineOk++;
    if (a === repeat) candidateOk++;
    console.log(`  ${describeConstraint(k).padEnd(42)} v${baseline.version}: ${cell(b).replace(/\*/g, "").padEnd(6)} v${candidate.version}: ${cell(a).replace(/\*/g, "").padEnd(6)} ${change(b, a).replace(/\*/g, "")}  (${after.details[j]})`);
    rows.push(`| ${j === 0 ? `\`${c.id}\`` : ""} | ${describeConstraint(k)} | v${baseline.version}: ${cell(b)} | ${cell(a)} | ${change(b, a)} |`);
  });
}
await tracing.shutdown();

// The prompt diff: from the (first) baseline version to the candidate.
const firstBaseline = policies.get([...baselineVersions][0]!)!;
const diff = lineDiff(firstBaseline.prompt, candidate.prompt);
const changed = diff.filter((l) => !l.startsWith("  ")).length;

const content = [
  `# Scorecard: concierge prompt ${candidate.promptVersion} (policy v${candidate.version})`,
  "",
  `${suite.cases.length} regression case(s) from [the suite](../regression-suite.json), replayed with ${model.label}.`,
  `Baseline: the policy version each case failed under. Candidate: [${POLICY_PATH}](../../${POLICY_PATH}) v${candidate.version}.`,
  repeat > 1 ? `Each case ran ${repeat} times; cells show passes.` : "Each case ran once.",
  "",
  "| | Baseline | Candidate |",
  "| --- | --- | --- |",
  `| Constraints passing | ${baselineOk}/${total} | ${candidateOk}/${total} |`,
  "",
  "## Per case",
  "",
  "| Case | Constraint | Baseline | Candidate | Change |",
  "| --- | --- | --- | --- | --- |",
  ...rows,
  "",
  `## What changed in the prompt (v${firstBaseline.version} to v${candidate.version}, ${changed} line(s))`,
  "",
  "```diff",
  ...diff,
  "```",
  "",
  "## Read with care",
  "",
  REHEARSAL
    ? "- This ran on the offline mock, which follows its prompt rules exactly. A real model will not: run with `--repeat 3` or more and read pass rates."
    : "- A real model varies between runs. Read pass rates, not single passes.",
  "- Cases were drafted by a script from runs a person overrode or that failed. Check each case still describes what you want.",
  "- Passing these cases means the agent avoids the mistakes it already made. It says nothing about new ones.",
  "",
].join("\n");

const path = `${SPACE}/evals/scorecards/policy-v${candidate.version}`;
const written = await upsertIfChanged(client, path, {
  title: `Scorecard: prompt ${candidate.promptVersion} (policy v${candidate.version})`,
  frontmatter: { description: "Regression replay of the concierge against a policy version." },
  content,
  note: `Replay of ${suite.cases.length} case(s)`,
});
console.log(`\nBaseline ${baselineOk}/${total}, candidate ${candidateOk}/${total} constraints passing.`);
console.log(written.changed ? `Wrote ${path} (v${written.version}).` : `${path} is already up to date (v${written.version}).`);
if (hasFlag("--ci") && candidateOk < total) process.exitCode = 1;
