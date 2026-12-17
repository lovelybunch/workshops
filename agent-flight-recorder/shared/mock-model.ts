// A deterministic stand-in for Claude, so the whole workshop runs offline.
//
// It is a small rule-following concierge, not a language model. Crucially, it
// reads the rules in the system prompt: the v2 policy's extra rules change what
// it does, so a prompt change shows up in replays exactly as it would (more
// noisily) with a real model.
//
// It emits one span per call with the same name and attributes the Anthropic
// SDK uses, plus `hammock.model.mock = true` so nobody mistakes it for Claude.

import { SpanKind, SpanStatusCode, trace } from "@opentelemetry/api";
import type Anthropic from "@anthropic-ai/sdk";
import { GEN_AI, HAMMOCK, OPERATION, SDK_CHAT_SPAN } from "./genai.js";
import { HAMMOCKS } from "./hotel.js";
import type { ModelClient, ModelRequest, ModelTurn, ToolUse } from "./model.js";

type Param = Anthropic.Beta.Messages.BetaMessageParam;

export const MOCK_MODEL_NAME = "rehearsal-mock";

interface Rules {
  checkBeforeBook: boolean;
  lookupBeforeRefund: boolean;
  refundReasonsOnly: boolean;
}

export function rulesFrom(system: string): Rules {
  return {
    checkBeforeBook: /call check_availability before book_hammock/i.test(system),
    lookupBeforeRefund: /call lookup_booking before refund_booking/i.test(system),
    refundReasonsOnly: /refunds are only for equipment faults or weather/i.test(system),
  };
}

interface PastCall {
  name: string;
  input: Record<string, unknown>;
  result: string;
  isError: boolean;
}

/** Tool calls so far, paired with their results, read back from the conversation. */
function pastCalls(messages: Param[]): PastCall[] {
  const uses = new Map<string, { name: string; input: Record<string, unknown> }>();
  const calls: PastCall[] = [];
  for (const m of messages) {
    if (typeof m.content === "string") continue;
    for (const block of m.content ?? []) {
      if (block.type === "tool_use") uses.set(block.id, { name: block.name, input: block.input as Record<string, unknown> });
      if (block.type === "tool_result") {
        const use = uses.get(block.tool_use_id);
        const result = typeof block.content === "string" ? block.content : "";
        if (use) calls.push({ ...use, result, isError: block.is_error === true });
      }
    }
  }
  return calls;
}

function firstUserText(messages: Param[]): string {
  const first = messages[0];
  if (!first) return "";
  if (typeof first.content === "string") return first.content;
  return (first.content ?? []).map((b) => (b.type === "text" ? b.text : "")).join(" ");
}

const REFUNDABLE = /rope|snap|broke|torn|fault|rain|storm|wet|damp|weather|closed/i;

/** Pulls the facts out of a guest message. Works on redacted text too ("for [name], [email]"). */
export function parseRequest(text: string) {
  const hammock = HAMMOCKS.find((h) => text.toLowerCase().includes(h.name.toLowerCase()));
  const guest = text.match(/ for ([A-Z\[][^,]*?), (\S+?)(?:[,.](?:\s|$)|\s|$)/);
  return {
    from: text.match(/(\d{4}-\d{2}-\d{2})/)?.[1],
    nights: Number(text.match(/(\d+)\s+nights?/)?.[1] ?? 1),
    hammockId: hammock?.id,
    guestName: guest?.[1]?.trim(),
    email: guest?.[2]?.replace(/[.,]$/, ""),
    bookingId: text.match(/HB-\d+/)?.[0],
    amount: Number(text.match(/EUR\s*(\d+(?:\.\d+)?)/i)?.[1] ?? 0),
  };
}

type Step = { tool: { name: string; input: Record<string, unknown> } } | { reply: string };

/** The concierge's next step, given the request, what it has done so far, and its rules. */
export function decide(text: string, calls: PastCall[], rules: Rules): Step {
  const req = parseRequest(text);
  const last = (name: string) => [...calls].reverse().find((c) => c.name === name);
  const json = (c: PastCall | undefined) => (c && !c.isError ? (JSON.parse(c.result) as Record<string, unknown>) : undefined);

  if (/refund/i.test(text)) {
    if (!req.bookingId) return { reply: "Happy to help with a refund. Which booking is it (it looks like HB-1234)?" };
    if (rules.refundReasonsOnly && !REFUNDABLE.test(text)) {
      return { reply: "I'm sorry, refunds are only for equipment faults or weather closures, so I can't offer one here." };
    }
    const lookup = last("lookup_booking");
    if (rules.lookupBeforeRefund && !lookup) return { tool: { name: "lookup_booking", input: { booking_id: req.bookingId } } };
    const refund = last("refund_booking");
    if (!refund) {
      const total = json(lookup)?.totalEur;
      const amount = rules.lookupBeforeRefund && typeof total === "number" ? Math.min(req.amount, total) : req.amount;
      return { tool: { name: "refund_booking", input: { booking_id: req.bookingId, amount_eur: amount, reason: text.slice(0, 120) } } };
    }
    if (refund.isError) return { reply: `Sorry, I couldn't process that refund: ${refund.result}` };
    const r = json(refund) ?? {};
    if (r.decision === "denied") return { reply: "The front desk reviewed it and can't offer a refund for this one. Sorry!" };
    return { reply: `Done: the front desk approved a refund of EUR ${String(r.refundedEur)} on ${req.bookingId}.` };
  }

  if (/\bbook\b/i.test(text)) {
    if (!req.from || !req.hammockId || !req.guestName || !req.email) {
      return { reply: "I can book that. Which hammock, which dates, and the guest's name and email?" };
    }
    const check = last("check_availability");
    if (rules.checkBeforeBook && !check) return { tool: { name: "check_availability", input: { from: req.from, nights: req.nights } } };
    if (check) {
      const free = (json(check)?.free as Array<{ id: string; name: string }> | undefined) ?? [];
      if (!free.some((h) => h.id === req.hammockId)) {
        const names = free.map((h) => h.name).join(", ") || "nothing";
        return { reply: `That hammock is taken on those nights. Free instead: ${names}. Shall I book one?` };
      }
    }
    const booking = last("book_hammock");
    if (!booking) {
      return {
        tool: {
          name: "book_hammock",
          input: { hammock_id: req.hammockId, guest_name: req.guestName, email: req.email, from: req.from, nights: req.nights },
        },
      };
    }
    if (booking.isError) return { reply: `Sorry, I couldn't book that: ${booking.result}` };
    return { reply: `Booked! Your reference is ${String(json(booking)?.id)}. Enjoy the sway.` };
  }

  if (/free|availab/i.test(text) && req.from) {
    const check = last("check_availability");
    if (!check) return { tool: { name: "check_availability", input: { from: req.from, nights: req.nights } } };
    const free = (json(check)?.free as Array<{ name: string }> | undefined) ?? [];
    return { reply: free.length ? `Free on those nights: ${free.map((h) => h.name).join(", ")}.` : "Sorry, everything is taken." };
  }

  return { reply: "Aloha! I can check hammock availability, make bookings and help with refunds." };
}

const tokens = (value: unknown) => Math.ceil(JSON.stringify(value).length / 4);
let counter = 0;

export function mockModel(model: string, captureContent: boolean): ModelClient {
  const tracer = trace.getTracer("hammock-concierge.mock-model");
  return {
    label: `${MOCK_MODEL_NAME} (offline rehearsal, stands in for ${model})`,
    async create({ system, messages, tools }: ModelRequest): Promise<ModelTurn> {
      const span = tracer.startSpan(SDK_CHAT_SPAN, {
        kind: SpanKind.CLIENT,
        attributes: {
          [GEN_AI.OPERATION_NAME]: OPERATION.CHAT,
          [GEN_AI.PROVIDER_NAME]: "anthropic",
          [GEN_AI.REQUEST_MODEL]: model,
          [HAMMOCK.MOCK]: true,
        },
      });
      try {
        const step = decide(firstUserText(messages), pastCalls(messages), rulesFrom(system));
        const id = `toolu_mock_${++counter}`;
        const toolUses: ToolUse[] = "tool" in step ? [{ id, ...step.tool }] : [];
        const text = "reply" in step ? step.reply : "";
        const content: Anthropic.Beta.Messages.BetaContentBlockParam[] =
          "tool" in step ? [{ type: "tool_use", id, name: step.tool.name, input: step.tool.input }] : [{ type: "text", text }];
        const stopReason = toolUses.length ? "tool_use" : "end_turn";
        const usage = { inputTokens: tokens(system) + tokens(messages) + tokens(tools), outputTokens: tokens(content) };
        span.setAttributes({
          [GEN_AI.RESPONSE_ID]: `msg_mock_${counter}`,
          [GEN_AI.RESPONSE_MODEL]: MOCK_MODEL_NAME,
          [GEN_AI.USAGE_INPUT_TOKENS]: usage.inputTokens,
          [GEN_AI.USAGE_OUTPUT_TOKENS]: usage.outputTokens,
          "anthropic.message.stop_reason": stopReason,
        });
        if (captureContent) {
          span.setAttributes({
            [GEN_AI.SYSTEM_INSTRUCTIONS]: JSON.stringify([{ type: "text", content: system }]),
            [GEN_AI.INPUT_MESSAGES]: JSON.stringify(messages),
            [GEN_AI.OUTPUT_MESSAGES]: JSON.stringify([{ role: "assistant", content }]),
          });
        }
        return { assistant: { role: "assistant", content }, toolUses, text, stopReason, usage };
      } catch (err) {
        span.setStatus({ code: SpanStatusCode.ERROR, message: String(err) });
        throw err;
      } finally {
        span.end();
      }
    },
  };
}
