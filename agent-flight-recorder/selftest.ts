// Offline checks: no Coconut, no Claude, no network.
//
//   npm run selftest
//
// Runs the concierge on the mock model with an in-memory span exporter, then
// checks the spans, the redaction, the run record, and the eval machinery.

import assert from "node:assert/strict";
import { context, trace } from "@opentelemetry/api";
import { AsyncLocalStorageContextManager } from "@opentelemetry/context-async-hooks";
import { InMemorySpanExporter, SimpleSpanProcessor, TracerProvider, type ReadableSpan } from "@opentelemetry/sdk-trace";
import * as semconv from "@opentelemetry/semantic-conventions/incubating";
import { buildRunRecord, parseFlightData, renderRunPage } from "./02-flight-recorder/record.js";
import { isoWeek } from "./03-oversight/queries.js";
import { checkConstraint, draftCase, lineDiff, mergeSuite } from "./04-traces-to-evals/cases.js";
import { runConcierge, type RunResult } from "./shared/agent.js";
import { scriptedFrontDesk } from "./shared/approver.js";
import { CONTENT_ATTRIBUTES, GEN_AI, HAMMOCK, OPERATION } from "./shared/genai.js";
import { decide, mockModel, parseRequest, rulesFrom } from "./shared/mock-model.js";
import { localPolicy } from "./shared/policy.js";
import { redactTrace, Redactor } from "./shared/redact.js";
import { REQUESTS } from "./shared/requests.js";

const memory = new InMemorySpanExporter();
trace.setGlobalTracerProvider(new TracerProvider({ spanProcessors: [new SimpleSpanProcessor({ exporter: memory })] }));
context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable());

const request = (id: string) => REQUESTS.find((r) => r.id === id)!.text;

async function run(id: string, opts: { capture?: boolean; prompt?: "v1" | "v2"; kind?: "live" | "eval" } = {}) {
  memory.reset();
  const result = await runConcierge({
    request: request(id),
    model: mockModel("claude-opus-5-5", opts.capture ?? false),
    policy: localPolicy(opts.prompt ?? "v1"),
    approver: scriptedFrontDesk,
    captureContent: opts.capture ?? false,
    kind: opts.kind,
  });
  return { result, spans: memory.getFinishedSpans().filter((s) => s.spanContext().traceId === result.traceId) };
}

const byOp = (spans: ReadableSpan[], op: string) => spans.filter((s) => s.attributes[GEN_AI.OPERATION_NAME] === op);

const checks: Array<[string, () => Promise<void> | void]> = [
  [
    "our gen_ai attribute names match the installed semantic-conventions package",
    () => {
      const expected: Record<string, string> = {
        OPERATION_NAME: semconv.ATTR_GEN_AI_OPERATION_NAME,
        PROVIDER_NAME: semconv.ATTR_GEN_AI_PROVIDER_NAME,
        AGENT_NAME: semconv.ATTR_GEN_AI_AGENT_NAME,
        AGENT_ID: semconv.ATTR_GEN_AI_AGENT_ID,
        AGENT_VERSION: semconv.ATTR_GEN_AI_AGENT_VERSION,
        AGENT_DESCRIPTION: semconv.ATTR_GEN_AI_AGENT_DESCRIPTION,
        REQUEST_MODEL: semconv.ATTR_GEN_AI_REQUEST_MODEL,
        RESPONSE_MODEL: semconv.ATTR_GEN_AI_RESPONSE_MODEL,
        RESPONSE_ID: semconv.ATTR_GEN_AI_RESPONSE_ID,
        USAGE_INPUT_TOKENS: semconv.ATTR_GEN_AI_USAGE_INPUT_TOKENS,
        USAGE_OUTPUT_TOKENS: semconv.ATTR_GEN_AI_USAGE_OUTPUT_TOKENS,
        TOOL_NAME: semconv.ATTR_GEN_AI_TOOL_NAME,
        TOOL_TYPE: semconv.ATTR_GEN_AI_TOOL_TYPE,
        TOOL_DESCRIPTION: semconv.ATTR_GEN_AI_TOOL_DESCRIPTION,
        TOOL_CALL_ID: semconv.ATTR_GEN_AI_TOOL_CALL_ID,
        TOOL_CALL_ARGUMENTS: semconv.ATTR_GEN_AI_TOOL_CALL_ARGUMENTS,
        TOOL_CALL_RESULT: semconv.ATTR_GEN_AI_TOOL_CALL_RESULT,
        INPUT_MESSAGES: semconv.ATTR_GEN_AI_INPUT_MESSAGES,
        OUTPUT_MESSAGES: semconv.ATTR_GEN_AI_OUTPUT_MESSAGES,
        SYSTEM_INSTRUCTIONS: semconv.ATTR_GEN_AI_SYSTEM_INSTRUCTIONS,
      };
      for (const [k, v] of Object.entries(expected)) assert.equal(GEN_AI[k as keyof typeof GEN_AI], v, k);
      assert.equal(OPERATION.INVOKE_AGENT, semconv.GEN_AI_OPERATION_NAME_VALUE_INVOKE_AGENT);
      assert.equal(OPERATION.EXECUTE_TOOL, semconv.GEN_AI_OPERATION_NAME_VALUE_EXECUTE_TOOL);
      assert.equal(OPERATION.CHAT, semconv.GEN_AI_OPERATION_NAME_VALUE_CHAT);
    },
  ],
  [
    "a run is one trace: invoke_agent at the root, model calls and tool calls beneath it",
    async () => {
      const { spans, result } = await run("refund-fault");
      const [root] = byOp(spans, OPERATION.INVOKE_AGENT);
      assert.ok(root && !root.parentSpanContext, "root has no parent");
      const rootId = root.spanContext().spanId;
      assert.ok(byOp(spans, OPERATION.CHAT).length >= 2);
      for (const s of [...byOp(spans, OPERATION.CHAT), ...byOp(spans, OPERATION.EXECUTE_TOOL)]) {
        assert.equal(s.parentSpanContext?.spanId, rootId, `${s.name} hangs off the root`);
      }
      const approval = spans.find((s) => s.name === "approval refund_booking")!;
      const tool = byOp(spans, OPERATION.EXECUTE_TOOL).find((s) => s.attributes[GEN_AI.TOOL_NAME] === "refund_booking")!;
      assert.equal(approval.parentSpanContext?.spanId, tool.spanContext().spanId, "the gate sits inside the tool call");
      assert.equal(approval.attributes[HAMMOCK.APPROVAL_DECISION], "approved");
      assert.equal(result.outcome, "completed");
    },
  ],
  [
    "content capture is off by default: no prompts, replies or tool arguments on any span",
    async () => {
      const { spans } = await run("book-ok");
      for (const s of spans) for (const k of CONTENT_ATTRIBUTES) assert.equal(s.attributes[k], undefined, `${s.name} has ${k}`);
      assert.ok(!JSON.stringify(spans.map((s) => s.attributes)).includes("Kealoha"));
    },
  ],
  [
    "redaction: key rules learn the guest's name, patterns catch emails and phones, tool names survive",
    async () => {
      const { spans } = await run("book-clash", { capture: true });
      const raw = JSON.stringify(spans.map((s) => s.attributes));
      assert.ok(raw.includes("Mo Palmer") && raw.includes("mo.palmer@example.net"), "captured before redaction");
      const { spans: clean, count } = redactTrace(spans);
      const text = JSON.stringify(clean.map((s) => s.attributes));
      for (const secret of ["Mo Palmer", "mo.palmer@example.net", "+44 7700 900123", "7700"]) assert.ok(!text.includes(secret), secret);
      assert.ok(text.includes("book_hammock") && text.includes("2026-12-24") && text.includes("coconut-corner"));
      assert.ok(count >= 4);
      assert.equal(clean.find((s) => !s.parentSpanContext)!.attributes[HAMMOCK.REDACTIONS], count);
    },
  ],
  [
    "redaction rules on their own: what they catch, and the free-text name they cannot",
    () => {
      const r = new Redactor();
      r.learn(JSON.stringify({ guest_name: "Kai Seabright", email: "kai@example.org" }));
      assert.equal(r.text("Kai Seabright <kai@example.org>, +1 555 010 0199"), "[name] <[email]>, [phone]");
      assert.equal(r.text("Booking HB-1042 from 2026-12-10"), "Booking HB-1042 from 2026-12-10");
      assert.equal(new Redactor().text("Tell Noa Reefsong I said hi"), "Tell Noa Reefsong I said hi", "names in free text slip through");
    },
  ],
  [
    "known gap: under prompt v2 the name never reaches a tool argument, so it survives redaction",
    async () => {
      const { spans } = await run("book-clash", { capture: true, prompt: "v2" });
      const text = JSON.stringify(redactTrace(spans).spans.map((s) => s.attributes));
      assert.ok(!text.includes("mo.palmer@example.net"), "the email pattern still works");
      assert.ok(text.includes("Mo Palmer"), "if this fails, redaction got better: update the 02 README");
    },
  ],
  [
    "the run record: metadata from spans, redacted flight data, retention date, and a parseable page",
    async () => {
      const { spans } = await run("refund-wet", { capture: true });
      const record = buildRunRecord(redactTrace(spans).spans)!;
      const m = record.metadata;
      assert.equal(m.outcome, "completed");
      assert.equal(m.approval, "modified");
      assert.equal(m["human-override"], true);
      assert.deepEqual(m.tools, ["refund_booking"]);
      assert.equal(m["tokens-in"], byOp(spans, OPERATION.CHAT).reduce((n, s) => n + Number(s.attributes[GEN_AI.USAGE_INPUT_TOKENS]), 0));
      assert.equal(m["retention-until"], new Date(Date.parse(m.started) + 183 * 86_400_000).toISOString().slice(0, 10));
      assert.match(record.path, /^runs\/\d{4}-\d{2}-\d{2}\/[0-9a-f]{32}$/);
      const page = renderRunPage(record);
      assert.ok(page.includes("](../../policies/hammock-concierge)") === false, "the local policy is not linked");
      assert.deepEqual(parseFlightData(page), record.flight);
      assert.equal(record.flight.approval?.approvedEur, 120);
    },
  ],
  [
    "replays (kind=eval) never become run records",
    async () => {
      const { spans } = await run("availability", { kind: "eval" });
      assert.equal(buildRunRecord(spans), undefined);
    },
  ],
  [
    "the mock reads its prompt: v1 books blind, v2 checks first",
    () => {
      const text = request("book-clash");
      const v1 = decide(text, [], rulesFrom(localPolicy("v1").prompt));
      const v2 = decide(text, [], rulesFrom(localPolicy("v2").prompt));
      assert.ok("tool" in v1 && v1.tool.name === "book_hammock");
      assert.ok("tool" in v2 && v2.tool.name === "check_availability");
      assert.equal(parseRequest("Book it for [name], [email], [phone].").guestName, "[name]", "redacted inputs still replay");
    },
  ],
  [
    "cases are drafted from overrides and failures, and a prompt fix shows up when checked",
    async () => {
      const { spans } = await run("book-clash", { capture: true });
      const record = buildRunRecord(redactTrace(spans).spans)!;
      const drafted = draftCase(record.path, record.metadata, record.flight);
      assert.ok(!("skip" in drafted));
      assert.ok(drafted.input.includes("[name]") && !drafted.input.includes("Palmer"));
      const results: Record<string, RunResult> = {
        v1: (await run("book-clash", { prompt: "v1" })).result,
        v2: (await run("book-clash", { prompt: "v2" })).result,
      };
      const pass = (v: string) => drafted.constraints.every((c) => checkConstraint(c, results[v]!).pass);
      assert.equal(pass("v1"), false);
      assert.equal(pass("v2"), true);
      assert.equal(mergeSuite({ description: "", cases: [drafted] }, [drafted]).added.length, 0, "merging is idempotent");
      assert.ok("skip" in draftCase("runs/x", { ...record.metadata }, { toolCalls: [] }), "no input, no case");
    },
  ],
  [
    "line diff and ISO weeks",
    () => {
      assert.deepEqual(lineDiff("a\nb\nc", "a\nx\nc"), ["  a", "- b", "+ x", "  c"]);
      assert.deepEqual(isoWeek("2026-12-17"), { label: "2026-W51", start: "2026-12-14", end: "2026-12-21" });
      assert.equal(isoWeek("2027-01-01").label, "2026-W53");
    },
  ],
];

let failed = 0;
for (const [name, fn] of checks) {
  try {
    await fn();
    console.log(`  ok    ${name}`);
  } catch (err) {
    failed++;
    console.log(`  FAIL  ${name}\n        ${(err as Error).message}`);
  }
}
console.log(failed ? `\n${failed} of ${checks.length} checks failed.` : `\nAll ${checks.length} checks passed.`);
process.exitCode = failed ? 1 : 0;
