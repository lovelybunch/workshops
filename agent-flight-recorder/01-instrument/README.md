# 01 · Instrument

**What it shows.** A tool-using agent emitting OpenTelemetry spans that follow the GenAI semantic conventions, and a span exporter that draws each trace as a tree.

**Run it.**

```sh
npm run instrument -- --mock
npm run instrument -- --mock --verbose
npm run instrument -- --mock --capture-content --verbose --only book-ok
npm run instrument -- --mock --prompt v2      # the fixed prompt from exercise 04
npm run instrument -- --mock --ask            # you are the front desk
npm run instrument                            # real Claude
```

No Coconut needed: the policy comes from [`shared/policy.ts`](../shared/policy.ts).

**The spans** ([`shared/agent.ts`](../shared/agent.ts)):

| Span | Kind | Made by | Key attributes |
| --- | --- | --- | --- |
| `invoke_agent hammock-concierge` | INTERNAL | us, one per run | `gen_ai.operation.name=invoke_agent`, `gen_ai.agent.*`, summed `gen_ai.usage.*`, `hammock.policy.*`, `hammock.run.outcome` |
| `anthropic.messages.create` | CLIENT | the Anthropic SDK (or the mock's copy) | `gen_ai.operation.name=chat`, `gen_ai.request.model`, `gen_ai.response.model`, `gen_ai.usage.input_tokens`, `gen_ai.usage.output_tokens` |
| `execute_tool <name>` | INTERNAL | us, one per tool call | `gen_ai.tool.name`, `gen_ai.tool.call.id`, `gen_ai.tool.type`, `error.type` on failure |
| `approval refund_booking` | INTERNAL | us, inside the refund tool | `hammock.approval.decision`, `.approver` (a role), `.requested_eur`, `.approved_eur` |

**What to look for.**

- With real Claude you add no model-call spans yourself: the SDK emits them under whatever span is active, as long as a context manager is registered ([`shared/telemetry.ts`](../shared/telemetry.ts)).
- The approval span's duration is how long the guest waited for a person.
- With `--capture-content`, `gen_ai.input.messages`, `gen_ai.tool.call.arguments` and friends appear, names and emails included. That is why it is off by default, as OpenTelemetry recommends. The SDK has the same switch (`openTelemetry.traces.contentMode`), and `CAPTURE_CONTENT` sets both.
- `book-clash` fails under prompt v1: the agent books Coconut Corner without checking, and it is taken on Christmas Eve.

**Trade-offs.**

- Custom attributes go in your own namespace (`hammock.*`), never in `gen_ai.*`.
- The conventions are still in Development. We keep the attribute names in one file and test them against the installed package. Pin versions.
- `--mock` is a rule-following stand-in, not a model. It emits the same span shape so everything downstream is exercised, but its token counts are estimates (characters / 4).
