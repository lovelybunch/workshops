# 01 · Signal model

Turn raw observations into verified signals, score accounts by stacked evidence, and ask Coconut for today's top accounts with one typed-records query.

## What it shows

- **Typed records.** `seed.ts` writes four templates (`account`, `observation`, `signal`, `draft`). Each is a page at `templates/<name>` whose frontmatter declares `metadataSchema.fields`. Records created from them are validated against the schema, and `records.query` lists them by metadata.
- **Verification as a pipeline** ([`checks.ts`](./checks.ts)). Cheap deterministic checks run first, in order: not a firmographic proxy, a known kind, a source link, a live link, a date, inside the freshness window, the required phrases. Only observations that pass all of them reach the judge.
- **A judge that must quote** ([`judge.ts`](./judge.ts)). Claude answers one narrow question with structured output: is this the signal, and which exact span shows it? The code then checks that the quote is really in the text and that any person it names is really in the source. A model that paraphrases or invents a name fails the check.
- **Near misses kept, with reasons.** Every observation becomes a `signal` record. The ones that failed have `verified: false`, `rejected-by` and `reason`, and are listed together in `reports/near-misses`.
- **Stacked scoring** ([`scoring.ts`](./scoring.ts)). Each distinct verified kind adds its tier weight (3, 2 or 1), fading to half across its window; two or more kinds multiply the total. Fit is a gate: a poor-fit account keeps its score but gets no priority.

## Run it

```sh
npm run seed
npm run verify            # Claude judges; add REHEARSAL=1 for the mock
npm run score
```

Change the date to watch signals age out of their windows:

```sh
GSL_TODAY=2027-01-20 npm run verify && GSL_TODAY=2027-01-20 npm run score
npm run verify && npm run score   # back to 2026-12-14
```

## What to look for

- `df-job` (Driftwood Freight) passes every deterministic check, because the text does say "hiring" and "Head of AI". It is a Senior Data Engineer ad with a "nice to have" bullet. Only the judge rejects it. This is why the judgment step exists.
- `mbp-hire` (Mango Bay Partners) is a real hire, 95 days ago. The window is 60. That ship has sailed.
- `mm-hire` (Monsoon Maritime) has no date. The verifier does not guess one.
- Frangipani Foods scores 2.55 on a fresh hire and still gets priority `none`: poor fit. Signal decides priority only among accounts worth having.
- Lagoon Logistics scores 5.1 from two stacked signals but stays B: the Head of AI role is vacant, so nobody owns the problem yet.
- The last block of `score` prints the exact `records.query` call. A dashboard, another agent or a teammate's script can run the same query and get the same list.

## Trade-offs

- **The link check is offline.** `LINK_STATUS` in `shared/world.ts` stands in for the web. In production, fetch each URL at verification time (HEAD, then GET on a 405), and re-verify before you send: pages move.
- **Phrase gates are brittle on purpose.** They are fast and explainable, and they only decide what the judge sees. They will miss phrasings you did not think of; read the near misses now and then and widen the patterns.
- **The judge costs a call per surviving observation.** It runs on a small model at low effort. At thousands of observations a day, batch it or cache verdicts by observation version.
- **The score is a heuristic.** The weights are a starting point the team agrees on, not a fitted model. Exercise 03 is where you find out which signals actually earn replies.
- **When not to use it:** if your list is small enough to read by hand, read it. The value here is consistency at volume and an audit trail of why each account is (or is not) on the list.
