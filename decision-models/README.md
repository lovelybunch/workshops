# Decision models workshop

A decision model takes shared evidence plus a batch of typed, bounded questions (yes or no, pick one of these options, place this on that scale) and returns probabilities instead of prose. This workshop puts one between two ends of a Coconut space: the evidence comes out with the `coco` CLI, and each decision goes back in as typed metadata with its provenance, behind thresholds you keep in code. After that, the answer is a `coco query` filter, not another model call. Reason once, look up forever.

Everything is shell: bash, `jq` and `coco`, plus one small Node script, `decide`, that talks to the model. Five exercises, all set at the (fictional) Coconut Cove Resort:

1. **Triage**: route 150 guest requests with one choice and one yes/no question, in three bands. The human queue is `coco query --filter band=review`.
2. **Decision-log hygiene**: one request, 45 yes/no questions about 14 decisions, combined into a status by explicit rules.
3. **Freshness gate**: judge handbook pages against newer linked notices, pin each verdict to a page version, and write warnings with If-Match, surviving exit code 6.
4. **Calibration**: read reviewer labels back, measure Brier score and calibration error, and propose new thresholds.
5. **Ensemble, abstention and cost**: decision model vs LLM judge vs a keyword rule, and when the model is worth paying for.

All of it runs offline with the `mock` provider against your Coconut, so you can rehearse without a single model key.

## Is this a decision-model-shaped problem?

The top comment on the [Hacker News thread about Gemini Decision 2](https://news.ycombinator.com/item?id=50911482) made the point this workshop is built around: decision models only pay off on problems that are already shaped like decisions. Check before you build:

- [ ] The answer space is bounded and known in advance: a fixed list of teams, yes or no, a four-level scale.
- [ ] The evidence fits in one input.
- [ ] You will act on a threshold, not on prose.
- [ ] You have labels to calibrate against, or you will collect them (exercise 04).
- [ ] Volume is high enough that per-question cost and latency matter.
- [ ] A wrong answer is recoverable, or a person reviews it.

When not to use one:

- Open-ended strategy, or anything where the useful output is an argument.
- Writing.
- Anything that needs a rationale you can show a regulator or a customer. A probability is not a reason.
- Tiny volumes. A person reading ten tickets a day is cheaper than this pipeline.
- Facts you can look up. A number in a database is a lookup, not a judgement. Exercise 02 asks "does this decision name an owner?" only for records whose `owner` field is empty.

## What a decision model is (December 2026)

The APIs below are Preview or beta. The request and response shapes come from the providers' docs as summarized when this workshop was written, and they may change: read the current docs before you rely on them.

| | OpenAI Decisions API | Gemini Decision 2 |
| --- | --- | --- |
| Call | `POST /v1/decisions` with `{ model, input, questions }`. Azure serves it at `/openai/v1/decisions`. | The Gemini Decisions API (Preview). |
| Model | `gpt-6-luna` | `gemini-decision-2` |
| Questions | `predicate` (yes/no, returns a probability), `choice` (options, each with a value and a description), `score` (ordered levels). Up to a few hundred per request. | yes/no (a probability, confidence is max(p, 1 - p)), single-select choice (2 to 255 options), rubric score. 1 to 1,000 per request, in one prefill pass over shared, possibly multimodal, input. |
| Answers | In question order, each with probabilities and a confidence. | Top option, per-option probabilities, confidence. |
| Docs | [Guide](https://developers.openai.com/api/docs/guides/decisions), [API reference](https://developers.openai.com/api/reference/resources/decisions/methods/create/) | [Gemini Decision 2](https://aistudio.google.com/docs/models/gemini-decision-2) |

Common guidance: give choice questions an "other" or manual-review option, and route answers in three bands (act above a high threshold, send the middle to a person, abstain at the bottom). Google advises re-tuning cutoffs per question type on labelled traffic.

There is pushback too. A confidence derived from the probabilities adds no information the probabilities did not already carry. And a Red Hat benchmark argued that decision models do not reliably beat an LLM judge or a trained classifier. Exercise 05 is how you check that claim on your own data.

The `claude` provider in `decide` emulates the same contract with structured outputs: a JSON schema makes Claude give a probability for every option. Those numbers are self-reported, not calibrated log-probabilities. Exercise 04 tells you what they are worth.

## How it fits together

```
 Coconut space                                              your repo
 ─────────────                                              ─────────
 tickets, decisions,   coco query / search / page get --json / page links
 handbook, notices   ───────────────────────────────▶ jq ──▶ bin/decide.mjs ──▶ lib/policy.jq
                                                     (evidence)   (probabilities)  + policy/thresholds.json
                                                                                    (bands, rules)
 typed metadata      ◀──── coco meta patch (checked against the template schema) ───────┘
 + provenance        ◀──── coco page edit (If-Match, retried on exit 6)
```

`decide` prints the same shape for every provider:

```json
{ "name": "route", "type": "choice", "answer": "boats",
  "probabilities": { "housekeeping": 0.01, "maintenance": 0.02, "kitchen": 0.01, "boats": 0.91, "front-desk": 0.03, "other": 0.02 },
  "confidence": 0.91 }
```

Thresholds are not applied in `decide`. Bands are policy, policy lives in `policy/thresholds.json`, and the same probabilities always give the same action. Every decision records where it came from:

| Metadata key | Example | Why |
| --- | --- | --- |
| `decided-by` | `mock:mock-decider-1` | Which provider and model answered. |
| `decision-spec` | `reef-decisions/specs/triage.json@v1` | Which questions, at which page version. |
| `thresholds` | `thresholds@0cf1c0cbb803` | A hash of the policy file that drew the bands. |
| `decided-at` | `2026-12-17T06:20:11Z` | When. `coco meta history` shows who changed what since. |

Question specs live in `specs/*.json` and, after the seed, as versioned JSON pages in the space. Scripts read the Coconut copy, so a decision can always be traced to the exact questions that produced it:

```sh
coco page versions reef-decisions/specs/triage.json
coco page get reef-decisions/specs/triage.json --version 1 > triage-v1.json
SPEC_SOURCE=repo ./01-triage/triage.sh --limit 5    # try a local edit before you publish it
```

## Setup

You need bash 4 or later (macOS ships 3.2: `brew install bash`), [jq](https://jqlang.org/download/) 1.6 or later, Node.js 22 or later, and a Coconut space you can write to. `npm install` brings the `coco` CLI (the `coconut` package) into `node_modules`.

```sh
cd decision-models
npm install
cp .env.example .env        # COCO_BASE_URL, COCO_API_KEY, COCO_SPACE
./scripts/preflight.sh      # tools, keys, the space
./scripts/selftest.sh       # offline checks: no Coconut, no keys
./scripts/seed.sh           # land Coconut Cove in your space
```

Create the space in Coconut first; the default name is `reef-decisions`. The seed adds four record types (`ticket`, `decision`, `handbook`, `notice`), the three question specs, 150 tickets (120 with held-out gold labels, split into `calib` and `test`), a 14-entry decision log, 7 handbook pages and 6 notices that link to them. It is safe to re-run: unchanged pages get no new revision.

The scripts call `coco` from `node_modules/.bin`. To run the look-ups yourself, use `npx coco ...` from this folder, or put `node_modules/.bin` on your `PATH`.

## 01 · Triage

Route every ticket that has no route yet. Watch the five steps: query, read, ask, band, write.

```sh
./01-triage/triage.sh
./01-triage/triage.sh            # again: nothing left to decide
npx coco query --space reef-decisions --filter band=review --order-by route-p
npx coco meta history reef-decisions/tickets/t-001
```

The second run makes no model calls. A routed ticket is a row in a metadata query from now on. The thresholds start cautious, so most tickets land in review; exercise 04 earns the right to automate more. [More](./01-triage/)

## 02 · Decision-log hygiene

The whole decision log is the shared input. Every question names one decision: is it still relevant, has a later decision replaced it, is it blocked, does it name an owner. One request, one prefill, 45 answers.

```sh
./02-decision-hygiene/hygiene.sh
npx coco query --space reef-decisions --filter hygiene=blocked
```

The rules that turn four probabilities into one status are a dozen lines of `jq` you can read and argue with. A model claim of "superseded" only counts if a later decision actually links to it. [More](./02-decision-hygiene/)

## 03 · Freshness gate

Only notices that took effect after a page was last reviewed count as evidence. Verdicts are pinned to the page version they judged, so a re-run with nothing new is a look-up. Warnings go into the page with `coco page edit` and If-Match.

```sh
./03-freshness-gate/freshness.sh --race    # someone fixes the ferry page mid-write
./03-freshness-gate/freshness.sh           # cached
./03-freshness-gate/new-notice.sh && ./03-freshness-gate/freshness.sh
npx coco page versions reef-decisions/handbook/ferry-schedule
```

With `--race`, a crew member fixes the ferry times while the banner is being written. The write fails with exit code 6, the script re-reads and judges again, and finds no banner is needed. [More](./03-freshness-gate/)

## 04 · Calibration

Reviewers label the review band, plus a random audit of the auto band, as metadata. Then measure, per question, whether the probabilities mean what they say.

```sh
./04-calibration/review.sh
./04-calibration/calibrate.sh
./04-calibration/calibrate.sh --split test
THRESHOLDS_FILE=out/thresholds.proposed.json ./01-triage/triage.sh --reband
```

Look for the line that compares answers stated at confidence 0.6 to 0.8: one question is right far more often than the other at the same number. Proposed thresholds go to `out/`, never straight into `policy/`. Re-banding uses the stored probabilities, so it costs no model calls. [More](./04-calibration/)

## 05 · Ensemble, abstention and cost

The same held-out tickets, four ways: the stored decision-model answers, an LLM judge, a keyword rule in `jq`, and "agree" (automate only when the model is confident and the keyword rule concurs). Thresholds are tuned on `calib` and scored on `test`.

```sh
./05-ensemble-cost/compare.sh
npx coco page get reef-decisions/scorecards/triage-mock-vs-mock
```

The verdict weighs model cost, reviewer time and the cost of a wrong automatic action, from `policy/costs.json`. Those numbers are illustrative, not provider prices: put in your own before you believe the answer. Expect at least one question where the keyword rule is as good as the model. [More](./05-ensemble-cost/)

## Real providers

Set `DECIDE_PROVIDER` to `openai`, `gemini` or `claude`, add the key to `.env`, and start small:

```sh
DECIDE_PROVIDER=openai ./01-triage/triage.sh --limit 10 --redo
JUDGE_PROVIDER=claude ./05-ensemble-cost/compare.sh
```

| Provider | Key | Model (override) | Notes |
| --- | --- | --- | --- |
| `mock` | none | `mock-decider-1` | Keyword and description overlap, softmax, seeded noise (`DECIDE_SEED`). Deterministic. Not a model. |
| `openai` | `OPENAI_API_KEY`, or `AZURE_OPENAI_ENDPOINT` + `AZURE_OPENAI_API_KEY` | `gpt-6-luna` (`OPENAI_DECISION_MODEL`) | Decisions API, preview. |
| `gemini` | `GEMINI_API_KEY` | `gemini-decision-2` (`GEMINI_DECISION_MODEL`) | Everything Gemini-specific is in one adapter, `geminiAdapter` in `bin/decide.mjs`. Its route and field names follow the Preview docs and may change; check them first. |
| `claude` | `ANTHROPIC_API_KEY` | `claude-haiku-5-5` (`DECIDE_CLAUDE_MODEL`), judge `claude-sonnet-5-5` (`JUDGE_CLAUDE_MODEL`) | Structured outputs with per-option probabilities. Self-reported, not calibrated. |

`DECIDE_CONCURRENCY` (default 4) caps parallel requests. A request that fails leaves its ticket undecided; the next run picks it up.

## Rehearse everything

```sh
./scripts/rehearse.sh
```

Runs the selftest, resets the space, then every exercise in order with the mock, including the re-runs that should make no model calls. It takes about a minute against a local Coconut.

## Cleanup

Coconut keeps shared pages: the API has no delete for them. To start over, clear every decision, review and banner (gold labels stay):

```sh
./scripts/seed.sh --reset
```

Handbook pages go back to their seeded text with `coco page restore`, which adds a revision, so the history of the banners stays visible. The notice from `new-notice.sh` stays: it is news. For a truly clean slate, seed a fresh space with `COCO_SPACE=another-space`. Proposed thresholds sit in `out/`, which Git ignores.
