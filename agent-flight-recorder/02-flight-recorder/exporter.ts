// The flight recorder: an OpenTelemetry SpanExporter that lands one Coconut
// `agent-run` record per finished agent trace.
//
// It sits behind RedactingExporter (shared/telemetry.ts), so what it receives
// is already redacted. It buffers spans until the trace's root span ends, then
// writes the record. Runs are append-only: a record is created once and never
// overwritten, and re-exporting the same trace is a no-op.
//
// If Coconut cannot be reached, the record goes to out/undelivered.jsonl
// instead of being dropped. A flight recorder that loses data when the network
// blips is not much of a flight recorder.

import { appendFileSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { ExportResultCode, type ExportResult } from "@opentelemetry/core";
import type { ReadableSpan, SpanExporter } from "@opentelemetry/sdk-trace";
import { CocoPreconditionRequiredError, type CocoClient } from "coconut-sdk";
import { isLocalRoot } from "../shared/tree.js";
import { AGENT_RUN_TEMPLATE, buildRunRecord, renderRunPage, type RunRecord } from "./record.js";

const OUT_DIR = fileURLToPath(new URL("../out/", import.meta.url));

export class CoconutRunExporter implements SpanExporter {
  private pending = new Map<string, ReadableSpan[]>();
  private inflight = new Set<Promise<void>>();
  readonly landed: string[] = [];

  constructor(
    private readonly client: CocoClient,
    private readonly space: string,
    private readonly log: (line: string) => void = (l) => console.log(l),
  ) {}

  export(spans: ReadableSpan[], done: (result: ExportResult) => void): void {
    const records: RunRecord[] = [];
    for (const span of spans) {
      const traceId = span.spanContext().traceId;
      const buffered = [...(this.pending.get(traceId) ?? []), span];
      if (isLocalRoot(span)) {
        this.pending.delete(traceId);
        const record = buildRunRecord(buffered);
        if (record) records.push(record);
      } else {
        this.pending.set(traceId, buffered);
      }
    }
    const work = Promise.all(records.map((r) => this.land(r))).then(() => undefined);
    this.inflight.add(work);
    work.finally(() => this.inflight.delete(work));
    work.then(
      () => done({ code: ExportResultCode.SUCCESS }),
      (error: Error) => done({ code: ExportResultCode.FAILED, error }),
    );
  }

  private async land(record: RunRecord): Promise<void> {
    try {
      await this.client.records.create(this.space, AGENT_RUN_TEMPLATE.name, {
        path: record.path,
        title: record.title,
        content: renderRunPage(record),
        metadata: { ...record.metadata },
        note: "Landed by the flight recorder",
      });
      this.landed.push(record.path);
      this.log(`  landed ${this.space}/${record.path}  (${record.metadata.outcome}, approval ${record.metadata.approval})`);
    } catch (err) {
      if (err instanceof CocoPreconditionRequiredError) return; // already landed: runs are append-only
      mkdirSync(OUT_DIR, { recursive: true });
      appendFileSync(`${OUT_DIR}undelivered.jsonl`, `${JSON.stringify({ space: this.space, ...record })}\n`);
      this.log(`  could not land ${record.path}: ${(err as Error).message}. Saved to out/undelivered.jsonl.`);
    }
  }

  async forceFlush(): Promise<void> {
    await Promise.all([...this.inflight]);
  }

  async shutdown(): Promise<void> {
    await this.forceFlush();
    if (this.pending.size > 0) {
      this.log(`  ${this.pending.size} trace(s) never finished; nothing landed for them.`);
      this.pending.clear();
    }
  }
}
