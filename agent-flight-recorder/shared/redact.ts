// Redaction: personal data out of spans before they leave the process.
//
// Two kinds of rule:
//
// 1. Key rules. A value under a known key (a tool argument named `guest_name`,
//    `email`, `phone`) is replaced wholesale, and *learned*: the same string is
//    then scrubbed everywhere else in the trace, e.g. from the guest's message.
// 2. Pattern rules. Regexes for things with a shape: emails, international
//    phone numbers, card-like digit runs.
//
// What this does not catch: a name that appears only in free text and never
// passes through a known key ("tell Kai I said hi"). Regexes cannot find
// names. That is the main reason content capture is off by default.
//
// RedactingExporter wraps any exporter (Coconut, OTLP) and holds each trace
// until its root span ends, so values learned late in a run (a tool argument)
// are scrubbed from spans that ended early (the first model call).

import type { Attributes, AttributeValue } from "@opentelemetry/api";
import { ExportResultCode, type ExportResult } from "@opentelemetry/core";
import type { ReadableSpan, SpanExporter } from "@opentelemetry/sdk-trace";
import type { TimedEvent } from "@opentelemetry/sdk-trace";
import { HAMMOCK } from "./genai.js";
import { isLocalRoot } from "./tree.js";

export interface PatternRule {
  name: string;
  pattern: RegExp;
  replacement: string;
}

export const PATTERN_RULES: PatternRule[] = [
  { name: "email", pattern: /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/g, replacement: "[email]" },
  { name: "phone", pattern: /\+\d{1,3}(?:[ -]?\d{2,4}){2,5}/g, replacement: "[phone]" },
  { name: "card", pattern: /\b(?:\d[ -]?){13,19}\b/g, replacement: "[card]" },
];

/**
 * Keys whose string values are personal data, and what replaces them. Keep
 * them specific: a bare `name` key would also match `{"type":"tool_use","name":
 * "book_hammock"}` and learn the tool's name as personal data.
 */
export const PERSONAL_KEYS: Record<string, string> = {
  guest_name: "[name]",
  email: "[email]",
  phone: "[phone]",
};

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

export class Redactor {
  private learned = new Map<string, string>();
  count = 0;

  /** Pass 1: remember every value under a personal key, anywhere in a JSON value. */
  learn(value: unknown, key?: string): void {
    if (typeof value === "string") {
      const replacement = key ? PERSONAL_KEYS[key] : undefined;
      if (replacement && value.length >= 3 && !value.startsWith("[")) this.learned.set(value, replacement);
      const parsed = parseJson(value);
      if (parsed !== undefined) this.learn(parsed);
    } else if (Array.isArray(value)) {
      for (const v of value) this.learn(v);
    } else if (value && typeof value === "object") {
      for (const [k, v] of Object.entries(value)) this.learn(v, k);
    }
  }

  /** Scrubs one string: learned values first (longest first), then patterns. */
  text(input: string): string {
    let out = input;
    const values = [...this.learned.keys()].sort((a, b) => b.length - a.length);
    for (const value of values) {
      const re = new RegExp(escape(value), "g");
      out = out.replace(re, () => {
        this.count++;
        return this.learned.get(value)!;
      });
    }
    for (const rule of PATTERN_RULES) {
      out = out.replace(rule.pattern, () => {
        this.count++;
        return rule.replacement;
      });
    }
    return out;
  }

  /** Pass 2: scrubs a JSON value, replacing personal keys wholesale. */
  value(value: unknown, key?: string): unknown {
    if (typeof value === "string") {
      const replacement = key ? PERSONAL_KEYS[key] : undefined;
      if (replacement && !value.startsWith("[")) {
        this.count++;
        return replacement;
      }
      const parsed = parseJson(value);
      return parsed !== undefined ? JSON.stringify(this.value(parsed)) : this.text(value);
    }
    if (Array.isArray(value)) return value.map((v) => this.value(v));
    if (value && typeof value === "object") {
      return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, this.value(v, k)]));
    }
    return value;
  }

  attributes(attributes: Attributes): Attributes {
    const out: Attributes = {};
    for (const [k, v] of Object.entries(attributes)) {
      out[k] = typeof v === "string" ? (this.value(v) as AttributeValue) : v;
    }
    return out;
  }
}

function parseJson(s: string): unknown {
  const t = s.trim();
  if (!(t.startsWith("{") || t.startsWith("["))) return undefined;
  try {
    return JSON.parse(t);
  } catch {
    return undefined;
  }
}

/** A copy of `span` with new attributes and events. Everything else is unchanged. */
function copySpan(span: ReadableSpan, attributes: Attributes, events: TimedEvent[]): ReadableSpan {
  return {
    name: span.name,
    kind: span.kind,
    spanContext: () => span.spanContext(),
    parentSpanContext: span.parentSpanContext,
    startTime: span.startTime,
    endTime: span.endTime,
    status: span.status.message ? { ...span.status, message: span.status.message } : span.status,
    attributes,
    links: span.links,
    events,
    duration: span.duration,
    ended: span.ended,
    resource: span.resource,
    instrumentationScope: span.instrumentationScope,
    droppedAttributesCount: span.droppedAttributesCount,
    droppedEventsCount: span.droppedEventsCount,
    droppedLinksCount: span.droppedLinksCount,
  };
}

/** Redacts every span of one trace together. The root span records how many replacements were made. */
export function redactTrace(spans: ReadableSpan[]): { spans: ReadableSpan[]; count: number } {
  const r = new Redactor();
  for (const span of spans) {
    for (const v of Object.values(span.attributes)) r.learn(v);
  }
  const redacted = spans.map((span) =>
    copySpan(
      span,
      r.attributes(span.attributes),
      span.events.map((e) => ({ ...e, attributes: e.attributes ? r.attributes(e.attributes) : undefined })),
    ),
  );
  return {
    count: r.count,
    spans: redacted.map((s) => (isLocalRoot(s) ? copySpan(s, { ...s.attributes, [HAMMOCK.REDACTIONS]: r.count }, s.events) : s)),
  };
}

export class RedactingExporter implements SpanExporter {
  private pending = new Map<string, ReadableSpan[]>();
  constructor(private readonly inner: SpanExporter) {}

  export(spans: ReadableSpan[], done: (result: ExportResult) => void): void {
    const ready: ReadableSpan[] = [];
    for (const span of spans) {
      const traceId = span.spanContext().traceId;
      const buffered = [...(this.pending.get(traceId) ?? []), span];
      if (isLocalRoot(span)) {
        this.pending.delete(traceId);
        ready.push(...redactTrace(buffered).spans);
      } else {
        this.pending.set(traceId, buffered);
      }
    }
    if (ready.length === 0) return done({ code: ExportResultCode.SUCCESS });
    this.inner.export(ready, done);
  }

  /** Sends what is left (traces whose root never ended), redacted with what is known. */
  async forceFlush(): Promise<void> {
    const leftovers = [...this.pending.values()].flatMap((spans) => redactTrace(spans).spans);
    this.pending.clear();
    if (leftovers.length) {
      await new Promise<void>((resolve) => this.inner.export(leftovers, () => resolve()));
    }
    await this.inner.forceFlush?.();
  }

  async shutdown(): Promise<void> {
    await this.forceFlush();
    await this.inner.shutdown();
  }
}
