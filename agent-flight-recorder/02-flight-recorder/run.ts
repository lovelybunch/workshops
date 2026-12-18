// Exercise 02: the same runs as 01, now landed in Coconut as `agent-run` records.
//
//   npm run record -- --mock                     # metadata only (the default)
//   npm run record -- --mock --capture-content   # opt in: redacted prompts and tool arguments too
//   TRACE_EXPORTERS=tree,coconut,otlp npm run record -- --mock   # and to your OTLP backend
//
// Needs `npm run seed` first (the record type and the policy page).

import { coco, SPACE } from "../shared/env.js";
import { loadPolicy } from "../shared/policy.js";
import { runRequests } from "../shared/runner.js";
import { exportersFromEnv, startTracing } from "../shared/telemetry.js";
import { CoconutRunExporter } from "./exporter.js";

const client = coco();
const policy = await loadPolicy(client, SPACE);
const recorder = new CoconutRunExporter(client, SPACE);
const tracing = startTracing({ exporters: exportersFromEnv(["tree", "coconut"]), coconut: recorder });
try {
  await runRequests(policy);
} finally {
  // The batch processor holds spans for a few seconds; shutdown flushes them, and the recorder writes.
  await tracing.shutdown();
}
console.log(`\n${recorder.landed.length} run record(s) landed in "${SPACE}". Next: npm run oversight`);
