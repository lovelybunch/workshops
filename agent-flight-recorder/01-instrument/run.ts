// Exercise 01: run the concierge with OpenTelemetry and look at the spans.
//
//   npm run instrument -- --mock                 # offline, span tree per run
//   npm run instrument -- --mock --verbose       # every attribute on every span
//   npm run instrument -- --mock --capture-content --verbose --only book-ok
//   npm run instrument                           # real Claude (needs credentials)
//
// No Coconut needed: the policy comes from shared/policy.ts.

import { flagValue, hasFlag } from "../shared/env.js";
import { localPolicy, type PromptVersion } from "../shared/policy.js";
import { runRequests } from "../shared/runner.js";
import { exportersFromEnv, startTracing } from "../shared/telemetry.js";

const tracing = startTracing({ exporters: exportersFromEnv(["tree"]), verboseTree: hasFlag("--verbose") });
try {
  await runRequests(localPolicy((flagValue("--prompt") as PromptVersion | undefined) ?? "v1"));
} finally {
  await tracing.shutdown();
}
