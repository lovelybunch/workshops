// A tiny stand-in for an OTLP backend, for trying the `otlp` exporter without
// Jaeger or a vendor account. It prints what arrives; it stores nothing.
//
//   npm run otlp:sink                       # terminal 1: listens on http://localhost:4318
//   TRACE_EXPORTERS=tree,otlp npm run instrument -- --mock --capture-content   # terminal 2
//
// For a real backend, point OTEL_EXPORTER_OTLP_ENDPOINT (and _HEADERS) at it
// instead. No code changes.

import { createServer } from "node:http";

const port = Number(process.env.OTLP_SINK_PORT ?? 4318);

interface OtlpAttribute { key: string; value: Record<string, unknown> }
interface OtlpSpan { name: string; traceId: string; attributes?: OtlpAttribute[] }
interface OtlpBody {
  resourceSpans?: Array<{ resource?: { attributes?: OtlpAttribute[] }; scopeSpans?: Array<{ scope?: { name?: string }; spans?: OtlpSpan[] }> }>;
}

const server = createServer((req, res) => {
  const chunks: Buffer[] = [];
  req.on("data", (c: Buffer) => chunks.push(c));
  req.on("end", () => {
    const raw = Buffer.concat(chunks);
    const type = req.headers["content-type"] ?? "";
    console.log(`\n${req.method} ${req.url}  ${type}  ${raw.length} bytes`);
    if (type.includes("json")) {
      const body = JSON.parse(raw.toString("utf8")) as OtlpBody;
      for (const rs of body.resourceSpans ?? []) {
        const service = rs.resource?.attributes?.find((a) => a.key === "service.name")?.value.stringValue;
        for (const ss of rs.scopeSpans ?? []) {
          for (const span of ss.spans ?? []) {
            console.log(`  ${String(service)}  ${ss.scope?.name ?? ""}  ${span.name}  trace=${span.traceId}`);
          }
        }
      }
      const text = raw.toString("utf8");
      console.log(`  contains an email address: ${/[\w.+-]+@[\w-]+\.[\w.]+/.test(text) ? "YES" : "no"}`);
    }
    res.writeHead(200, { "content-type": "application/json" });
    res.end("{}");
  });
});
server.listen(port, () => console.log(`OTLP sink listening on http://localhost:${port}/v1/traces (Ctrl+C to stop)`));
