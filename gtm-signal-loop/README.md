# GTM signal loop

Build a small outbound loop on Coconut: find buying signals worth acting on, turn them into drafts a human approves, read the replies honestly, and let the numbers tune the playbook. Everything runs against your Coconut space with `coconut-sdk`, and Claude does the two judgment steps with structured outputs. A deterministic mock stands in for Claude, so you can rehearse the whole loop without a key.

The design goal comes from our outbound lead:

> "the most important thing for me would be identifying high quality signal and associated outreach strategy + constant analysis and iteration to fine tune so response rate improves"

Four exercises, one per part of that sentence:

1. **Signal model**: typed records for accounts, observations and signals; a verifier that throws out stale, unsourced and look-alike evidence; stacked-signal scoring; today's top accounts from one metadata query.
2. **Outreach strategy**: per account, a signal, a voice and an arm from the playbook page; a Claude draft that quotes its evidence; a human approval step.
3. **Response analysis**: a reply simulator with a hidden truth, Beta-Binomial posteriors, "is this difference real?", sample-size guidance, segments kept apart, and a weekly report page.
4. **Iteration**: Thompson sampling with guardrails decides next week's drafts; the playbook is rewritten every week with versioned writes, and its metadata history shows it learning.

All companies, people, links and replies are synthetic. The accounts are an archipelago of invented firms (Palm Ridge Capital, Lagoon Logistics, Coral Key Advisors and friends); links use the reserved `.example` domain.

## The practice behind it

These are the rules the loop encodes. They are how a working outbound team operates, written down so a program can follow them too.

- **A signal is evidence the prospect has the problem now**, not a firmographic proxy. A firm that has just hired a Head of AI or Head of Data has someone with a mandate, and scattered context is the first wall that person hits. Funding rounds and headcount growth describe the company, not the problem.
- **Stacked signals beat single ones.** A new data leader plus a partner complaining in public about re-finding memos is worth more than either alone. A vacant role counts, but may have nobody who owns the problem yet.
- **Signals go stale.** Each kind has a freshness window (60 days for a hire, 30 for a post) and a tier.
- **Verify every signal before it counts**: a live source, a date inside the window, and text that really names the signal. A "nice to have" bullet in some other job ad is not the signal. Never invent a date, a person or a link. Fewer, stronger targets beat a padded list, and near misses are kept separately, with the reason.
- **Size decides framing even when the signal decides priority.** Boutique firms get a partner voice, mid-market firms a practitioner voice. Each segment's reply rate is tracked on its own, so one cohort cannot contaminate the other.
- **Drafts only.** A human approves every message. The first message after a connect has no ask.
- **Response rate is the outcome.** Iterate on signal x angle x channel, and be honest about what the numbers can and cannot tell you yet.

## What ends up in your space

| Path | What it is | Written by |
| --- | --- | --- |
| `templates/account`, `observation`, `signal`, `draft` | Record types: pages whose frontmatter declares a metadata schema | `npm run seed` |
| `accounts/<slug>` | 14 synthetic accounts; scores and priority land in their metadata | 01 |
| `observations/<id>` | Raw job posts, posts and news items, as collected | 01 |
| `signals/<id>` | One record per observation: `verified: true`, or a near miss with `rejected-by` and `reason` | 01 |
| `reports/near-misses` | The near misses, together, with reasons | 01 |
| `playbook/outreach` | The rules, the angles, and next week's allocation per segment | seeded in 01, rewritten by 04 |
| `drafts/<slug>` | A message for review, `status: draft-for-review` until a human decides | 02 |
| `outcomes/week-NN.json` | Each week's sends and replies, as a JSON page | 03 and 04 |
| `reports/response` | The weekly response report | 03 and 04 |

## Setup

You need Node.js 22 or later, a Coconut space, and a Coconut key that can write to it. Claude credentials are optional: without them, rehearse with the mock.

| Package | Version | Used for |
| --- | --- | --- |
| [`coconut-sdk`](https://www.npmjs.com/package/coconut-sdk) | `^0.4.0` | Every read and write: typed records, metadata queries, versions, metadata history |
| [`@anthropic-ai/sdk`](https://www.npmjs.com/package/@anthropic-ai/sdk) | `^1.21.0` | The judge (01) and the drafter (02), with structured outputs |
| [`zod`](https://www.npmjs.com/package/zod) | `^4.1.0` | The structured output schemas |

```sh
cd gtm-signal-loop
npm install
cp .env.example .env     # set COCO_BASE_URL, COCO_API_KEY and COCO_SPACE
npm run preflight
```

For Claude, run `ant auth login` (or set `ANTHROPIC_API_KEY`). The judge defaults to `claude-haiku-5-5` and the drafter to `claude-opus-5-5`; override them with `GSL_JUDGE_MODEL` and `GSL_DRAFT_MODEL`.

To rehearse without a key, set `REHEARSAL=1` (or pass `--mock`) on any command. `npm run rehearse` runs all four exercises end to end that way. Every script is safe to re-run: writes are compared first, so an unchanged page or metadata key is left alone.

"Today" is fixed at 2026-12-14 (`GSL_TODAY`) and every random draw is seeded (`GSL_SEED`), so you get the same numbers as the person next to you.

## 01 · Signal model

Seed the records, verify the observations, and score the accounts:

```sh
npm run seed
npm run verify
npm run score
```

Of 19 observations, 12 become signals and 7 are kept as near misses: a funding round and a headcount bump (proxies, not signals), a dead link, a pasted screenshot with no source, a hire with no date, a hire 95 days old, and a Senior Data Engineer ad whose "nice to have" bullet mentions a Head of AI. That last one passes every deterministic check; only the judge catches it. The scores end with one typed-records query for today's list, led by Palm Ridge Capital (a new Head of Data and a partner's post about re-finding memos). See [01-signal-model](./01-signal-model/).

## 02 · Outreach strategy

Draft for the A and B accounts, then review:

```sh
npm run draft
npm run approve
npm run approve -- palm-ridge-capital
npm run approve -- tidepool-health --reject "Priya moved to the board; find her successor"
```

Each draft records its arm (`signal:angle:channel`), its voice and the exact evidence it quotes, and is checked for the house rules before you see it. Approving is a metadata change, so `pages.metadataHistory` keeps who approved what and when. Nothing is ever sent. See [02-outreach-strategy](./02-outreach-strategy/).

## 03 · Response analysis

Simulate four weeks of even-split outreach, then read them:

```sh
npm run simulate
npm run analyze -- --through 4
npm run analyze -- --through 4 --truth   # peek at the hidden reply rates
```

After four weeks and about 290 sends, the report mostly says "can't tell yet", and that is the honest answer: the boutique leader it shows is not the true best arm. It also tells you how many sends it would take to know. See [03-response-analysis](./03-response-analysis/).

## 04 · Iteration

Let Thompson sampling run a quarter, weeks 5 to 16:

```sh
npm run iterate
npm run analyze
npm run draft          # the learned playbook now picks the arms for real accounts
```

Watch the expected reply rate move from about 12% under the even split to about 16% (perfect knowledge would get about 19%), a teammate's edit to the playbook survive a version conflict, and the playbook's metadata history record each week's leaders. By week 16 the loop has found both segments' true best arms. See [04-iteration](./04-iteration/).

## Checks

```sh
npm run selftest    # offline: statistics against hand-derived values, verifier, guardrails, simulator
npm run typecheck   # tsc --noEmit
```

## When not to use this

- **At low volume.** The statistics need hundreds of sends per segment to separate arms. Under about 50 sends a week per segment, read the replies and use judgment instead; a bandit will mostly report noise.
- **When replies are the wrong outcome.** This loop optimises reply rate. "Please remove me" counts as a reply. If you can label positive replies or meetings, optimise those instead.
- **When the world is moving.** Thompson sampling assumes reply rates stay put. Seasons, news and saturation change them. The exploration floor helps; discounting old weeks helps more.
- **As a judge of copy quality.** The arm is the unit here, not the sentence. A bad draft in a good arm still goes nowhere, which is why a person reads every one.

## Cleanup

Pages stay in your space; the SDK has no page delete. Re-running any step rewrites the same pages, and `npm run seed -- --reset-playbook` puts the playbook back to an even split. To start completely fresh, point `COCO_SPACE` at a new space.
