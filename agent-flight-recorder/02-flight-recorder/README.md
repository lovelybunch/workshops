# 02 · Flight recorder

**What it shows.** A custom `SpanExporter` ([`exporter.ts`](./exporter.ts)) that turns each finished agent trace into a Coconut `agent-run` record: queryable metadata, a readable page, and redacted flight data. Plus the same spans over OTLP to any backend, by configuration.

**Run it.** After `npm run seed`:

```sh
npm run record -- --mock                     # metadata only (the default)
npm run record -- --mock --capture-content   # opt in: redacted input, reply, tool arguments
TRACE_EXPORTERS=tree,coconut,otlp npm run record -- --mock
```

**How it fits together.**

```text
runConcierge ──spans──▶ BatchSpanProcessor ──▶ RedactingExporter ──▶ CoconutRunExporter ──▶ runs/<date>/<trace-id>
                     └▶ BatchSpanProcessor ──▶ RedactingExporter ──▶ OTLPTraceExporter  ──▶ your backend
                     └▶ SimpleSpanProcessor ─▶ TreeExporter (terminal)
```

Both exporters wait for a trace's root span before acting: the run record needs the whole trace, and redaction needs values learned late in the run (a `guest_name` argument) to scrub spans that ended early (the first model call, which saw the guest's message).

**The record** ([`record.ts`](./record.ts)). Metadata fields, all queryable:

`agent`, `agent-version`, `model`, `provider`, `prompt-version`, `policy-path`, `policy-version`, `tokens-in`, `tokens-out`, `tool-calls`, `tools`, `outcome`, `approval`, `human-override`, `started`, `duration-ms`, `retention-until`, `trace-id`, `content-captured`, `redactions`.

The page links to the policy page and names the version the agent ran under. The policy page holds the prompt, so "which rules was it following?" has an exact answer: `npx coco page get "$COCO_SPACE/policies/hammock-concierge" --version <n>`.

**The redaction rule** ([`shared/redact.ts`](../shared/redact.ts)):

- *Key rules*: values under `guest_name`, `email`, `phone` are replaced and learned, then scrubbed everywhere else in the trace.
- *Pattern rules*: emails, `+`-prefixed phone numbers, card-like digit runs.
- Tested in `npm run selftest`, including one thing it cannot do: a name that only appears in free text.

**What to look for.**

- Open a record with content captured, and one without. Then search your space for `Kealoha` or `example.com`: nothing to find.
- Now record under prompt v2 (`npm run policy -- v2`, then `npm run record -- --mock --capture-content`) and search for `Palmer`. It is there. Under v2 the concierge checks availability, finds Coconut Corner taken, and never calls `book_hammock`, so the redactor never sees a `guest_name` to learn from, and no regex can find a name in free text. A prompt change changed what leaked. Test redaction with searches like this, and keep content capture off unless you need it.
- Run the same command twice: new runs, new records. Records are append-only and keyed by trace ID.
- Stop Coconut (or break `COCO_BASE_URL`) and run again: records go to `out/undelivered.jsonl` instead of vanishing.

**Trade-offs.**

- Redact before data leaves the process, or in an OpenTelemetry Collector in front of every backend. Redacting only in one exporter leaves the others raw.
- Keep the key rules specific. An early version here redacted any `name` key and scrubbed the tool names (`{"type":"tool_use","name":"book_hammock"}`) out of every record.
- A booking ID is still personal data if it links to a guest. Redaction lowers risk; it does not anonymise.
- One page per run is fine for a concierge. For high volume, sample or land daily rollups.
