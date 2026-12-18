// Exercise 04, step 1: draft regression cases from runs a person overrode or
// that failed.
//
//   npm run evals:build
//
// Reads `agent-run` records (metadata query), parses each run's redacted flight
// data, drafts cases, and merges them into evals/regression-suite.json. Cases
// already in the suite are left alone, so re-running adds nothing new.

import type { MetadataQueryItem } from "coconut-sdk";
import { parseFlightData, type RunMetadata } from "../02-flight-recorder/record.js";
import { coco, SPACE } from "../shared/env.js";
import { describeConstraint, draftCase, mergeSuite, type EvalCase } from "./cases.js";
import { loadSuite, saveSuite, SUITE_PATH } from "./suite.js";

const client = coco();
const query = async (filters: Parameters<typeof client.records.query>[2]) =>
  (await client.records.query(SPACE, "agent-run", { ...filters, limit: 500 })).items;

// Two questions, one answer set: overridden by a person, or failed.
const [overridden, failed] = await Promise.all([
  query({ filters: [{ key: "human-override", op: "eq", value: true }] }),
  query({ filters: [{ key: "outcome", op: "eq", value: "failed" }] }),
]);
const runs = new Map<string, MetadataQueryItem>([...overridden, ...failed].map((r) => [r.path, r]));
console.log(`${runs.size} candidate run(s): ${overridden.length} overridden, ${failed.length} failed.\n`);

const drafted: EvalCase[] = [];
let skipped = 0;
for (const run of runs.values()) {
  const page = await client.pages.get(run.path);
  const meta = run.metadata as unknown as RunMetadata;
  const result = draftCase(run.path.slice(SPACE.length + 1), meta, parseFlightData(page.content));
  if ("skip" in result) {
    skipped++;
    console.log(`  skip   ${run.title}: ${result.skip}`);
    continue;
  }
  drafted.push(result);
  console.log(`  draft  ${result.id}  from ${run.title}`);
  console.log(`         "${result.input}"`);
  console.log(`         ${result.constraints.map(describeConstraint).join("; ")}`);
}

const { suite, added } = mergeSuite(await loadSuite(client, SPACE), drafted);
if (added.length) {
  const version = await saveSuite(client, SPACE, suite, `Drafted ${added.length} case(s) from run records`);
  console.log(`\nAdded ${added.length} case(s). ${SPACE}/${SUITE_PATH} is v${version} with ${suite.cases.length} case(s).`);
} else {
  console.log(`\nNo new cases. ${SPACE}/${SUITE_PATH} has ${suite.cases.length} case(s).`);
}
console.log(`${skipped} run(s) skipped. Drafted cases have "reviewed": false. Read them before they gate anything.`);
console.log("Next: npm run evals:replay -- --mock");
