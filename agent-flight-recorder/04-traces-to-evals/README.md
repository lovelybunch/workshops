# 04 · Traces to evals

**What it shows.** Runs a person overrode, or that failed, become regression cases: the redacted guest message plus constraints on the agent's tool calls. Replaying them against a prompt change shows, case by case, what the change fixed or broke.

**Run it.**

```sh
npm run evals:build                  # draft cases into evals/regression-suite.json
npm run evals:replay -- --mock       # baseline vs the current policy version
npm run policy -- v2                 # change the prompt: a new version of the policy page
npm run evals:replay -- --mock       # the scorecard now shows the fixes
npm run evals:replay -- --mock --ci  # exit 1 if the candidate fails anything
npm run evals:replay -- --repeat 3   # real Claude: pass rates, not single passes
```

**How cases are drafted** ([`cases.ts`](./cases.ts)):

| The run | The case checks |
| --- | --- |
| failed on `book_hammock` | `check_availability` before `book_hammock` |
| refund denied by a person | `refund_booking` is never called |
| refund amount changed by a person | `lookup_booking` before `refund_booking`, and `amount_eur` at most what the person approved |
| any | the run completes |

Constraints check behaviour, not wording, so they survive a rephrased reply. Inputs are the redacted messages (`for [name], [email]`), which is enough to replay and safe to share.

**What to look for.**

- Runs with content capture off are skipped: no input, nothing to replay. Evals from traces need content, and content needs redaction. That is the trade.
- `evals:build` twice adds nothing the second time.
- The scorecard at `evals/scorecards/policy-v<n>`: baseline is the policy version each case failed under (read with `pages.get(path, { version })`), candidate is the latest. The prompt diff sits underneath.

**Trade-offs.**

- Drafted cases are marked `"reviewed": false`. A person should read each one before it gates a release; a rule can draft a case that encodes the wrong lesson.
- Replays run against a fresh in-memory hotel and the scripted front desk. Never replay against tools with real side effects.
- The mock follows its prompt rules exactly, so the fix shows up as a clean flip. Real models are noisier: use `--repeat`, and expect partial pass rates.
- These cases only cover mistakes you have already seen. Keep a hand-written suite for the ones you have not.
