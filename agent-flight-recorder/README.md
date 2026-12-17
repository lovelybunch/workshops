# Agent flight recorder workshop

The Hammock Hotel (fictional, small, very relaxed) has an AI concierge. It checks which hammocks are free, books them, and proposes refunds that a person on the front desk approves. This workshop gives it a flight recorder: what the agent did, under which rules, and who said yes.

Four short exercises, all built on published npm packages:

1. **Instrument**: OpenTelemetry spans for every run, model call and tool call, using the GenAI semantic conventions (`gen_ai.*`). Print the span tree in the terminal.
2. **Flight recorder**: a custom span exporter that lands one Coconut `agent-run` record per trace, redacted, linked to the policy version the agent ran under. The same spans can go to Jaeger, Honeycomb or any OTLP backend.
3. **Oversight and retention**: metadata queries for runs that hit the approval gate, runs a person overrode, and records past their retention date. A weekly report page.
4. **Traces to evals**: turn overridden and failed runs into regression cases, replay them against a prompt change, and land a scorecard that shows the difference.

Everything runs offline on a deterministic mock model (`--mock`). With Claude credentials, the same code calls Claude.

> **Logging is not compliance.** This workshop touches the EU AI Act's record-keeping and human-oversight duties because they are a good reason to build a flight recorder. Recording events does not make a system compliant, and a hotel concierge is almost certainly not a high-risk system anyway. See [The EU AI Act, briefly](#the-eu-ai-act-briefly). This is not legal advice; check with counsel.

## Setup

You need Node.js 22.15 or later (the OpenTelemetry SDK 3.x packages require it) and a Coconut space you can write to. These exercises use:

| Package | Version | What it does here |
| --- | --- | --- |
| `@opentelemetry/api` | 1.10 | The tracing API the agent code calls |
| `@opentelemetry/sdk-trace` | 3.2 | Tracer provider, span processors, in-memory and console exporters |
| `@opentelemetry/context-async-hooks` | 3.2 | Keeps parent and child spans connected across `await` |
| `@opentelemetry/exporter-trace-otlp-http` | 0.303 | OTLP over HTTP, for your own backend |
| `@opentelemetry/semantic-conventions` | 1.45 | Checked against our `gen_ai.*` names in the selftest |
| `@anthropic-ai/sdk` | 1.22 | Claude, which emits its own OpenTelemetry span per call |
| `coconut-sdk`, `coconut` (`coco` CLI) | 0.4 | Run records, metadata queries, reports |

Install and configure:

```sh
cd agent-flight-recorder
npm install
cp .env.example .env       # set COCO_BASE_URL, COCO_API_KEY and COCO_SPACE
npm run preflight
npm run selftest           # offline checks, no network
npm run seed               # record type, policy page, some older runs
```

For real Claude runs, sign in with `ant auth login` (or set `ANTHROPIC_API_KEY`) and leave out `--mock`. Without credentials, add `--mock` to any command, or set `REHEARSAL=1`.

To run the whole workshop end to end on the mock, against your space:

```sh
npm run rehearse
```

## 01 · Instrument

Six guest messages, one trace each, printed as a tree:

```sh
npm run instrument -- --mock
npm run instrument -- --mock --verbose                                   # every attribute
npm run instrument -- --mock --capture-content --verbose --only book-ok  # opt in to content
```

```text
invoke_agent hammock-concierge     41 ms  outcome=completed  prompt=v1  tokens 1143 in / 75 out
├─ anthropic.messages.create      0 ms  rehearsal-mock  515 in / 53 out  stop=tool_use
├─ execute_tool refund_booking     40 ms
│  └─ approval refund_booking     40 ms  approved by front-desk (scripted)  EUR 90 -> 90
└─ anthropic.messages.create      0 ms  rehearsal-mock  628 in / 22 out  stop=end_turn
```

Look for the `book-clash` run: under prompt v1 the concierge books without checking and fails. Exercise 04 fixes that. Details in [01-instrument](./01-instrument/).

## 02 · Flight recorder

The same runs, now landed in Coconut as `agent-run` records under `runs/<date>/<trace-id>`:

```sh
npm run record -- --mock                     # metadata only
npm run record -- --mock --capture-content   # plus redacted input, reply and tool arguments
```

Open a record in Coconut. It links to `policies/hammock-concierge` and says which version of that page the agent ran under. Search your space for `Kealoha` or `example.com`: nothing. After exercise 04 (prompt v2), search for `Palmer`: the [02 README](./02-flight-recorder/) explains why it is there.

Send the same spans to your own backend by changing configuration only:

```sh
npm run otlp:sink                            # terminal 1: a tiny local OTLP receiver
TRACE_EXPORTERS=tree,coconut,otlp npm run record -- --mock --capture-content   # terminal 2

# or a real backend, e.g. Honeycomb:
OTEL_EXPORTER_OTLP_ENDPOINT=https://api.honeycomb.io \
OTEL_EXPORTER_OTLP_HEADERS=x-honeycomb-team=your-key \
TRACE_EXPORTERS=tree,coconut,otlp npm run record -- --mock
```

Details in [02-flight-recorder](./02-flight-recorder/).

## 03 · Oversight and retention

```sh
npm run oversight
npx coco records list "$COCO_SPACE" agent-run --filter 'human-override=true'
npx coco records list "$COCO_SPACE" agent-run --filter "retention-until<$(date +%F)"
```

The report lands at `oversight/weekly/<YYYY-Www>`: runs, approval-gate decisions, the override rate, tokens, and records past their retention date. Details in [03-oversight](./03-oversight/).

## 04 · Traces to evals

```sh
npm run evals:build                  # draft cases from overridden and failed runs
npm run evals:replay -- --mock       # replay against the current prompt
npm run policy -- v2                 # change the prompt (a new policy page version)
npm run evals:replay -- --mock       # replay again: the scorecard shows what changed
```

The scorecard at `evals/scorecards/policy-v<n>` compares each case under the policy version it failed with against the new one, constraint by constraint, with the prompt diff underneath. Details in [04-traces-to-evals](./04-traces-to-evals/).

## A note on the conventions

The GenAI semantic conventions are still marked Development. In `@opentelemetry/semantic-conventions` 1.45.0, the `gen_ai.*` constants in the `/incubating` entry point are already marked deprecated, pointing at a new GenAI conventions repository that publishes no npm package yet. The attribute names themselves have not changed. So this workshop keeps its own copy of the names in [`shared/genai.ts`](./shared/genai.ts), and `npm run selftest` checks them against the installed package. Pin your versions, and expect to touch that file when you upgrade.

The Anthropic SDK names its model-call span `anthropic.messages.create`, not the convention's `chat {model}`. Both carry `gen_ai.operation.name = chat`, which is what the flight recorder reads.

## The EU AI Act, briefly

Not legal advice. Check with counsel, and check the dates: they have moved.

- **Record-keeping (Art. 12).** High-risk AI systems must technically allow automatic recording of events over their lifetime, so that risks can be identified, post-market monitoring works, and deployers can monitor operation.
- **Keeping the logs (Art. 19 for providers, Art. 26(6) for deployers).** Logs under their control are kept for a period appropriate to the purpose, at least six months, unless other law (data protection law in particular) says otherwise. That is why `retention-until` is a first-class field here, set to 183 days.
- **Human oversight (Art. 14).** People overseeing a high-risk system must be able to decide not to use it, or to override or reverse its output. The approval gate and the `human-override` field are a small, concrete version of that.
- **Transparency.** Providers tell deployers how to collect and read the logs (Art. 13), and people should know when they are talking to an AI (Art. 50). The concierge's prompt covers the second; documentation covers the first.
- **When.** Obligations for general-purpose AI models have applied since 2 August 2025. The Digital Omnibus on AI (reported as adopted in July 2026, Regulation (EU) 2026/1744) moved the high-risk obligations for Annex III systems from 2 August 2026 to 2 December 2027, and those for AI in products covered by Annex I to 2 August 2028. Sources: the [European Parliament legislative train](https://www.europarl.europa.eu/legislative-train/package-digital-package/file-digital-omnibus-on-ai), [Orrick](https://www.orrick.com/ja-JP/Insights/2026/07/EU-AI-Act-Update-Digital-Omnibus-Finalizes-8-Compliance-Changes), [Gibson Dunn](https://www.gibsondunn.com/eu-ai-act-omnibus-agreement).

What a flight recorder does **not** do: classify your system, run a risk-management process, write technical documentation, make your oversight meaningful (a rubber stamp still logs "approved"), or settle the tension between keeping logs and the GDPR's storage limitation and data minimisation. It gives you evidence. Whether the evidence shows compliance is a different question.

## When not to do this

- **You need raw content for debugging.** Keep it in a trace backend with a short TTL that you can purge. Coconut keeps every page revision and its API cannot delete shared pages, so land only redacted, minimal records there.
- **High volume.** One page per run suits an agent that handles hundreds of conversations a day, not millions. Sample, or land daily rollups instead.
- **You already have an LLM observability tool.** Send it the same spans over OTLP and use the flight recorder only for the records people need to read, query and keep.

## Cleanup

Nothing runs in the background. To reset the prompt for another round, run `npm run policy -- v1`. Run records, reports and scorecards stay in your space: the Coconut API has no delete for shared pages, so a workshop space you can archive is a good idea.
