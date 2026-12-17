// OpenTelemetry setup, shared by every exercise. Where spans go is a list of
// exporters chosen at run time (TRACE_EXPORTERS), so sending the same spans to
// Jaeger, Honeycomb or any OTLP backend is a configuration change, not a code
// change.
//
//   tree     a span tree per run in the terminal (exercise 01)
//   console  the SDK's raw ConsoleSpanExporter, every attribute
//   coconut  the flight recorder: one run record per trace (exercise 02)
//   otlp     OTLP over HTTP; reads the standard OTEL_EXPORTER_OTLP_* variables
//
// Coconut and OTLP get the RedactingExporter in front of them: whatever leaves
// the process is redacted. The terminal exporters print what the process saw.

import { context, propagation, trace } from "@opentelemetry/api";
import { AsyncLocalStorageContextManager } from "@opentelemetry/context-async-hooks";
import { CompositePropagator, W3CBaggagePropagator, W3CTraceContextPropagator } from "@opentelemetry/core";
import { OTLPTraceExporter } from "@opentelemetry/exporter-trace-otlp-http";
import { resourceFromAttributes } from "@opentelemetry/resources";
import {
  BatchSpanProcessor,
  ConsoleSpanExporter,
  SimpleSpanProcessor,
  TracerProvider,
  type SpanExporter,
  type SpanProcessor,
} from "@opentelemetry/sdk-trace";
import { AGENT } from "./agent.js";
import { RedactingExporter } from "./redact.js";
import { TreeExporter } from "./tree.js";

export const EXPORTER_NAMES = ["tree", "console", "coconut", "otlp"] as const;
export type ExporterName = (typeof EXPORTER_NAMES)[number];

/** TRACE_EXPORTERS if set, else the exercise's default. */
export function exportersFromEnv(defaults: ExporterName[]): ExporterName[] {
  const raw = process.env.TRACE_EXPORTERS;
  if (!raw) return defaults;
  const names = raw.split(",").map((s) => s.trim()).filter(Boolean);
  for (const n of names) {
    if (!(EXPORTER_NAMES as readonly string[]).includes(n)) {
      throw new Error(`Unknown exporter "${n}" in TRACE_EXPORTERS. Use any of: ${EXPORTER_NAMES.join(", ")}.`);
    }
  }
  return names as ExporterName[];
}

export interface Tracing {
  provider: TracerProvider;
  /** Flushes every exporter (the flight recorder writes on flush) and stops. */
  shutdown(): Promise<void>;
}

export function startTracing(options: {
  exporters: ExporterName[];
  /** Exercise 02 passes the flight recorder in; it needs a Coconut client. */
  coconut?: SpanExporter;
  verboseTree?: boolean;
}): Tracing {
  const processors: SpanProcessor[] = [];
  for (const name of options.exporters) {
    if (name === "tree") {
      processors.push(new SimpleSpanProcessor({ exporter: new TreeExporter({ verbose: options.verboseTree }) }));
    } else if (name === "console") {
      processors.push(new SimpleSpanProcessor({ exporter: new ConsoleSpanExporter() }));
    } else if (name === "coconut") {
      if (!options.coconut) throw new Error("The coconut exporter is only available in exercise 02 and later.");
      processors.push(new BatchSpanProcessor({ exporter: new RedactingExporter(options.coconut) }));
    } else if (name === "otlp") {
      // No options: URL and headers come from OTEL_EXPORTER_OTLP_ENDPOINT / _HEADERS
      // (default http://localhost:4318/v1/traces).
      processors.push(new BatchSpanProcessor({ exporter: new RedactingExporter(new OTLPTraceExporter()) }));
    }
  }

  const provider = new TracerProvider({
    resource: resourceFromAttributes({
      "service.name": process.env.OTEL_SERVICE_NAME ?? AGENT.name,
      "service.version": AGENT.version,
    }),
    spanProcessors: processors,
  });
  trace.setGlobalTracerProvider(provider);
  // Lets child spans (ours and the Anthropic SDK's) find their parent across awaits.
  context.setGlobalContextManager(new AsyncLocalStorageContextManager().enable());
  // Sends traceparent with Claude API requests, so server-side spans can join the trace.
  propagation.setGlobalPropagator(
    new CompositePropagator({ propagators: [new W3CTraceContextPropagator(), new W3CBaggagePropagator()] }),
  );

  return {
    provider,
    async shutdown() {
      await provider.forceFlush();
      await provider.shutdown();
    },
  };
}
