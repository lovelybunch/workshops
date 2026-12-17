// The Hammock Hotel concierge: a small tool-using agent with a manual loop, so
// we can put a human approval gate in front of refunds and a span around
// everything that matters.
//
// The span tree of one run, following the GenAI semantic conventions:
//
//   invoke_agent hammock-concierge          (ours: one per run, the trace root)
//   ├─ anthropic.messages.create            (the Anthropic SDK's, or the mock's copy)
//   ├─ execute_tool check_availability      (ours: one per tool call)
//   ├─ anthropic.messages.create
//   ├─ execute_tool refund_booking
//   │  └─ approval refund_booking           (ours: the human gate, its duration is the wait)
//   └─ anthropic.messages.create

import { SpanKind, SpanStatusCode, trace, type Span } from "@opentelemetry/api";
import type Anthropic from "@anthropic-ai/sdk";
import type { ApprovalDecision, Approver } from "./approver.js";
import { GEN_AI, HAMMOCK, OPERATION } from "./genai.js";
import { Hotel, TOOLS, ToolError } from "./hotel.js";
import type { ModelClient, ToolUse } from "./model.js";
import type { Policy } from "./policy.js";

export const AGENT = {
  name: "hammock-concierge",
  version: "1.0.0",
  description: "Answers Hammock Hotel guests: availability, bookings, refunds (refunds need a person).",
} as const;

export interface RunOptions {
  request: string;
  model: ModelClient;
  policy: Policy;
  approver: Approver;
  captureContent: boolean;
  /** "eval" runs are replays: the flight recorder skips them. */
  kind?: "live" | "eval";
  maxTurns?: number;
}

export interface ToolCallRecord {
  name: string;
  input: Record<string, unknown>;
  isError: boolean;
  result: string;
}

export interface RunResult {
  traceId: string;
  outcome: "completed" | "failed";
  reply: string;
  toolCalls: ToolCallRecord[];
  approval?: ApprovalDecision & { requestedEur: number };
}

const tracer = trace.getTracer("hammock-concierge", AGENT.version);

export async function runConcierge(opts: RunOptions): Promise<RunResult> {
  const { request, model, policy, approver, captureContent } = opts;
  const maxTurns = opts.maxTurns ?? 8;

  return tracer.startActiveSpan(
    `${OPERATION.INVOKE_AGENT} ${AGENT.name}`,
    {
      // INTERNAL: this agent runs in our process. A remote agent service would be CLIENT.
      kind: SpanKind.INTERNAL,
      attributes: {
        [GEN_AI.OPERATION_NAME]: OPERATION.INVOKE_AGENT,
        [GEN_AI.PROVIDER_NAME]: "anthropic",
        [GEN_AI.AGENT_NAME]: AGENT.name,
        [GEN_AI.AGENT_ID]: AGENT.name,
        [GEN_AI.AGENT_VERSION]: AGENT.version,
        [GEN_AI.AGENT_DESCRIPTION]: AGENT.description,
        [HAMMOCK.RUN_KIND]: opts.kind ?? "live",
        [HAMMOCK.POLICY_PATH]: policy.path,
        [HAMMOCK.POLICY_VERSION]: policy.version,
        [HAMMOCK.PROMPT_VERSION]: policy.promptVersion,
        [HAMMOCK.RETENTION_DAYS]: policy.retentionDays,
        [HAMMOCK.CONTENT_CAPTURED]: captureContent,
      },
    },
    async (root): Promise<RunResult> => {
      const result: RunResult = { traceId: root.spanContext().traceId, outcome: "failed", reply: "", toolCalls: [] };
      const hotel = new Hotel();
      const messages: Anthropic.Beta.Messages.BetaMessageParam[] = [{ role: "user", content: request }];
      const usage = { input: 0, output: 0 };
      if (captureContent) {
        root.setAttribute(GEN_AI.INPUT_MESSAGES, JSON.stringify([{ role: "user", parts: [{ type: "text", content: request }] }]));
      }
      try {
        let lastToolFailed = false;
        let finished = false;
        for (let turn = 0; turn < maxTurns && !finished; turn++) {
          const t = await model.create({ system: policy.prompt, messages, tools: TOOLS });
          usage.input += t.usage.inputTokens;
          usage.output += t.usage.outputTokens;
          messages.push(t.assistant);
          if (t.toolUses.length === 0) {
            result.reply = t.text;
            finished = true;
            break;
          }
          // Every tool_result of a turn goes back in one user message.
          const results: Anthropic.Beta.Messages.BetaToolResultBlockParam[] = [];
          for (const use of t.toolUses) {
            const call = await executeTool(use, hotel, approver, captureContent, result);
            result.toolCalls.push(call);
            lastToolFailed = call.isError;
            results.push({ type: "tool_result", tool_use_id: use.id, content: call.result, is_error: call.isError });
          }
          messages.push({ role: "user", content: results });
        }
        // Failed: ran out of turns, or the last thing that happened before the reply was a tool error.
        result.outcome = finished && !lastToolFailed ? "completed" : "failed";
        if (result.outcome === "failed") root.setStatus({ code: SpanStatusCode.ERROR, message: "run did not complete" });
        if (captureContent) {
          root.setAttribute(GEN_AI.OUTPUT_MESSAGES, JSON.stringify([{ role: "assistant", parts: [{ type: "text", content: result.reply }] }]));
        }
        return result;
      } catch (err) {
        root.recordException(err as Error);
        root.setStatus({ code: SpanStatusCode.ERROR, message: (err as Error).message });
        throw err;
      } finally {
        root.setAttributes({
          [GEN_AI.USAGE_INPUT_TOKENS]: usage.input,
          [GEN_AI.USAGE_OUTPUT_TOKENS]: usage.output,
          [HAMMOCK.RUN_OUTCOME]: result.outcome,
        });
        root.end();
      }
    },
  );
}

async function executeTool(
  use: ToolUse,
  hotel: Hotel,
  approver: Approver,
  captureContent: boolean,
  run: RunResult,
): Promise<ToolCallRecord> {
  const definition = TOOLS.find((t) => t.name === use.name);
  return tracer.startActiveSpan(
    `${OPERATION.EXECUTE_TOOL} ${use.name}`,
    {
      kind: SpanKind.INTERNAL,
      attributes: {
        [GEN_AI.OPERATION_NAME]: OPERATION.EXECUTE_TOOL,
        [GEN_AI.TOOL_NAME]: use.name,
        [GEN_AI.TOOL_CALL_ID]: use.id,
        [GEN_AI.TOOL_TYPE]: "function",
        ...(definition?.description ? { [GEN_AI.TOOL_DESCRIPTION]: definition.description } : {}),
      },
    },
    async (span) => {
      // Arguments and results are content: they carry names, emails, booking IDs.
      if (captureContent) span.setAttribute(GEN_AI.TOOL_CALL_ARGUMENTS, JSON.stringify(use.input));
      try {
        const output = await runTool(use, hotel, approver, run);
        const json = JSON.stringify(output);
        if (captureContent) span.setAttribute(GEN_AI.TOOL_CALL_RESULT, json);
        return { name: use.name, input: use.input, isError: false, result: json };
      } catch (err) {
        const type = err instanceof ToolError ? err.type : "exception";
        const message = err instanceof Error ? err.message : String(err);
        span.setStatus({ code: SpanStatusCode.ERROR, message: type });
        span.setAttributes({ "error.type": type, [HAMMOCK.TOOL_ERROR]: message });
        return { name: use.name, input: use.input, isError: true, result: message };
      } finally {
        span.end();
      }
    },
  );
}

async function runTool(use: ToolUse, hotel: Hotel, approver: Approver, run: RunResult): Promise<unknown> {
  const input = use.input;
  switch (use.name) {
    case "check_availability":
      return hotel.checkAvailability({ from: String(input.from), nights: Number(input.nights) });
    case "lookup_booking":
      return hotel.lookupBooking({ booking_id: String(input.booking_id) });
    case "book_hammock":
      return hotel.book({
        hammock_id: String(input.hammock_id),
        guest_name: String(input.guest_name),
        email: String(input.email),
        from: String(input.from),
        nights: Number(input.nights),
      });
    case "refund_booking": {
      const request = { booking_id: String(input.booking_id), amount_eur: Number(input.amount_eur), reason: String(input.reason) };
      const decision = await approvalGate(request, hotel, approver);
      run.approval = { ...decision, requestedEur: request.amount_eur };
      if (decision.decision === "denied") return { decision: "denied", refundedEur: 0, note: decision.note };
      return { decision: decision.decision, ...hotel.refund({ booking_id: request.booking_id, amount_eur: decision.amountEur }) };
    }
    default:
      throw new ToolError("unknown_tool", `No tool named ${use.name}`);
  }
}

/** The human gate. Its span's duration is how long the guest waited for a person. */
async function approvalGate(
  request: { booking_id: string; amount_eur: number; reason: string },
  hotel: Hotel,
  approver: Approver,
): Promise<ApprovalDecision> {
  return tracer.startActiveSpan("approval refund_booking", { kind: SpanKind.INTERNAL }, async (span: Span) => {
    try {
      const decision = await approver(request, hotel);
      span.setAttributes({
        [HAMMOCK.APPROVAL_DECISION]: decision.decision,
        [HAMMOCK.APPROVAL_APPROVER]: decision.approver,
        [HAMMOCK.APPROVAL_REQUESTED_EUR]: request.amount_eur,
        [HAMMOCK.APPROVAL_APPROVED_EUR]: decision.amountEur,
      });
      return decision;
    } finally {
      span.end();
    }
  });
}
