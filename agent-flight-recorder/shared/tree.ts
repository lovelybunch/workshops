// Prints each finished trace as a tree in the terminal, and renders the same
// tree for run records. A span exporter is just "what to do with finished
// spans": this one buffers a trace until its root ends, then draws it.

import { SpanStatusCode } from "@opentelemetry/api";
import { ExportResultCode, hrTimeToMilliseconds, type ExportResult } from "@opentelemetry/core";
import type { ReadableSpan, SpanExporter } from "@opentelemetry/sdk-trace";
import { GEN_AI, HAMMOCK, OPERATION } from "./genai.js";

export function isLocalRoot(span: ReadableSpan): boolean {
  return !span.parentSpanContext || span.parentSpanContext.isRemote === true;
}

function summary(span: ReadableSpan): string {
  const a = span.attributes;
  const parts: string[] = [];
  const op = a[GEN_AI.OPERATION_NAME];
  if (op === OPERATION.INVOKE_AGENT) {
    parts.push(`outcome=${String(a[HAMMOCK.RUN_OUTCOME])}`, `prompt=${String(a[HAMMOCK.PROMPT_VERSION])}`);
    parts.push(`tokens ${String(a[GEN_AI.USAGE_INPUT_TOKENS] ?? 0)} in / ${String(a[GEN_AI.USAGE_OUTPUT_TOKENS] ?? 0)} out`);
  } else if (op === OPERATION.CHAT) {
    parts.push(String(a[GEN_AI.RESPONSE_MODEL] ?? a[GEN_AI.REQUEST_MODEL]));
    parts.push(`${String(a[GEN_AI.USAGE_INPUT_TOKENS] ?? "?")} in / ${String(a[GEN_AI.USAGE_OUTPUT_TOKENS] ?? "?")} out`);
    if (a["anthropic.message.stop_reason"]) parts.push(`stop=${String(a["anthropic.message.stop_reason"])}`);
  } else if (a[HAMMOCK.APPROVAL_DECISION]) {
    parts.push(
      `${String(a[HAMMOCK.APPROVAL_DECISION])} by ${String(a[HAMMOCK.APPROVAL_APPROVER])}`,
      `EUR ${String(a[HAMMOCK.APPROVAL_REQUESTED_EUR])} -> ${String(a[HAMMOCK.APPROVAL_APPROVED_EUR])}`,
    );
  }
  if (span.status.code === SpanStatusCode.ERROR && op !== OPERATION.INVOKE_AGENT) {
    parts.push(`ERROR ${String(a["error.type"] ?? span.status.message ?? "")}`);
  }
  return parts.join("  ");
}

/** Draws one trace. `verbose` adds every attribute under each span. */
export function renderTree(spans: ReadableSpan[], options: { verbose?: boolean } = {}): string {
  const byParent = new Map<string, ReadableSpan[]>();
  const roots: ReadableSpan[] = [];
  const ids = new Set(spans.map((s) => s.spanContext().spanId));
  for (const span of spans) {
    const parent = span.parentSpanContext?.spanId;
    if (!parent || !ids.has(parent)) roots.push(span);
    else byParent.set(parent, [...(byParent.get(parent) ?? []), span]);
  }
  const byStart = (x: ReadableSpan, y: ReadableSpan) => hrTimeToMilliseconds(x.startTime) - hrTimeToMilliseconds(y.startTime);
  const lines: string[] = [];
  const walk = (span: ReadableSpan, prefix: string, childPrefix: string) => {
    const ms = hrTimeToMilliseconds(span.duration).toFixed(0).padStart(5);
    lines.push(`${prefix}${span.name}  ${ms} ms  ${summary(span)}`.trimEnd());
    if (options.verbose) {
      for (const [k, v] of Object.entries(span.attributes)) lines.push(`${childPrefix}    · ${k} = ${JSON.stringify(v)}`);
    }
    const children = (byParent.get(span.spanContext().spanId) ?? []).sort(byStart);
    children.forEach((child, i) => {
      const last = i === children.length - 1;
      walk(child, `${childPrefix}${last ? "└─ " : "├─ "}`, `${childPrefix}${last ? "   " : "│  "}`);
    });
  };
  for (const root of roots.sort(byStart)) walk(root, "", "");
  return lines.join("\n");
}

/** Prints a tree per trace when the trace's root span ends. */
export class TreeExporter implements SpanExporter {
  private pending = new Map<string, ReadableSpan[]>();
  constructor(private readonly options: { verbose?: boolean; print?: (text: string) => void } = {}) {}

  export(spans: ReadableSpan[], done: (result: ExportResult) => void): void {
    for (const span of spans) {
      const traceId = span.spanContext().traceId;
      const buffered = [...(this.pending.get(traceId) ?? []), span];
      if (isLocalRoot(span)) {
        this.pending.delete(traceId);
        (this.options.print ?? console.log)(`\n${renderTree(buffered, this.options)}\n`);
      } else {
        this.pending.set(traceId, buffered);
      }
    }
    done({ code: ExportResultCode.SUCCESS });
  }

  async shutdown(): Promise<void> {
    this.pending.clear();
  }
}
