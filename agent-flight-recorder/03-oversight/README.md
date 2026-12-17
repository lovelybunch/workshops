# 03 · Oversight and retention

**What it shows.** Oversight questions answered with metadata queries over `agent-run` records, and a weekly report page built from nothing else.

**Run it.**

```sh
npm run oversight                         # this ISO week
npm run oversight -- --as-of 2026-12-17   # a fixed date, reproducible
npm run oversight -- --dry-run            # print only
```

The same questions from a shell ([`queries.ts`](./queries.ts) prints them at the end of the report):

```sh
npx coco records list "$COCO_SPACE" agent-run --filter 'approval!=none'
npx coco records list "$COCO_SPACE" agent-run --filter 'human-override=true'
npx coco records list "$COCO_SPACE" agent-run --filter 'outcome=failed'
npx coco records list "$COCO_SPACE" agent-run --filter "retention-until<$(date +%F)"
```

**What to look for.**

- The report at `oversight/weekly/<YYYY-Www>`: runs, gate decisions, override rate, tokens, prompt versions in use, and links to every override and failure.
- The retention section lists the seeded runs from spring 2026, now past their date.
- Re-run without new runs: nothing is written. Add runs and re-run: the same page gets a new version, so its history shows how the week developed.

**Trade-offs.**

- Retention is reported, not enforced. Coconut keeps every revision and its API cannot delete shared pages, so deletion is a decision for whoever owns the space. That is the main reason only redacted, minimal records land here.
- The override rate is a smoke alarm, not a verdict. Zero overrides can mean a great agent or a front desk that clicks "approve" without reading. Sample and read some approved runs too.
- Metadata says what happened, not whether it was right. For that you need the evals in exercise 04, and people.
