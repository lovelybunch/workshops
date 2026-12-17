// Runs guest requests through the concierge and prints the conversation.
// Exercises 01 and 02 share it; they differ only in where the spans go.

import { interactiveFrontDesk, scriptedFrontDesk } from "./approver.js";
import { runConcierge, type RunResult } from "./agent.js";
import { CAPTURE_CONTENT, flagValue, hasFlag, MODEL, REHEARSAL } from "./env.js";
import { mockModel } from "./mock-model.js";
import { anthropicModel, type ModelClient } from "./model.js";
import type { Policy } from "./policy.js";
import { REQUESTS } from "./requests.js";

export function pickModel(): ModelClient {
  return REHEARSAL ? mockModel(MODEL, CAPTURE_CONTENT) : anthropicModel(CAPTURE_CONTENT);
}

/** Runs every request (or `--only <id>`), one trace each. */
export async function runRequests(policy: Policy): Promise<RunResult[]> {
  const model = pickModel();
  const only = flagValue("--only");
  const requests = only ? REQUESTS.filter((r) => r.id === only) : REQUESTS;
  if (requests.length === 0) throw new Error(`No request "${only}". Try one of: ${REQUESTS.map((r) => r.id).join(", ")}.`);
  const approver = hasFlag("--ask") ? interactiveFrontDesk : scriptedFrontDesk;

  console.log(`Model: ${model.label}`);
  console.log(`Policy: ${policy.path} v${policy.version} (prompt ${policy.promptVersion})`);
  console.log(`Content capture: ${CAPTURE_CONTENT ? "ON (prompts, replies and tool arguments go on spans)" : "off"}`);

  const results: RunResult[] = [];
  for (const request of requests) {
    console.log(`\n── ${request.id}: ${request.shows}`);
    console.log(`Guest:     ${request.text}`);
    let result: RunResult;
    try {
      result = await runConcierge({ request: request.text, model, policy, approver, captureContent: CAPTURE_CONTENT });
    } catch (err) {
      // The trace is still recorded (status ERROR). Stop here: the next request would fail the same way.
      console.error(`\nThe run failed: ${(err as Error).message}`);
      if (!REHEARSAL) console.error("For Claude, run `ant auth login` or set ANTHROPIC_API_KEY. To rehearse offline, add --mock.");
      process.exitCode = 1;
      break;
    }
    console.log(`Concierge: ${result.reply || "(no reply)"}`);
    console.log(`           outcome=${result.outcome}  trace=${result.traceId}`);
    results.push(result);
  }
  return results;
}
