# 04 · Iteration

Close the loop. Each simulated week, Thompson sampling decides how the next week's drafts are spread across arms, guardrails keep it honest, replies come back, and the playbook page in Coconut is rewritten with a versioned write. Twelve weeks later you can see what it learned, what it cost, and how the playbook changed along the way.

## What it shows

- **Thompson sampling** ([`../shared/sim.ts`](../shared/sim.ts), `thompson`). For every draft slot, draw one plausible reply rate per (segment, arm) from its posterior and give the slot to the highest draw that still has an eligible account. Arms you are unsure about sometimes draw high, so they keep being tried; arms that are clearly worse stop being drawn. No tuning knob decides how much to explore: the width of the posterior does.
- **Guardrails before optimisation.** 80 drafts a week. One draft per account per week, and a 4-week cooldown after a send (the per-account cap). Any arm with fewer than 20 sends gets one draft a week whatever the posterior says, up to 10% of capacity (the exploration floor). Every draft still goes to a human; the simulator's reviewer approves about 92%. Nothing auto-sends.
- **Versioned writes with conflict handling** ([`../shared/playbook.ts`](../shared/playbook.ts), `writePlaybook`). Read the playbook, render the new version on top of it (keeping the `## Team notes` section), and write with `expectedVersion`, which the SDK sends as `If-Match`. In week 5 a teammate saves a note between the loop's read and its write: the write fails with `CocoVersionConflictError`, the loop re-reads, re-applies, and the note survives.
- **The playbook's history.** Every weekly write is a page revision (`pages.versions`, with a note like "Week 9: 14 replies from 71 sends") and a metadata patch (`pages.metadataHistory`: leaders and P(best) per segment, week by week).
- **An honest yardstick.** Each week is scored three ways against the hidden truth: what the loop sent, what an even split would have sent to the same accounts, and what a policy that knew the truth would have sent.

## Run it

```sh
npm run iterate               # weeks 5 to 16, replayed from 03's history
npm run iterate -- --weeks 24 # keep going
npm run analyze               # the report, now through week 16
npm run draft                 # real accounts, drafted from the learned playbook
```

`iterate` always replays from the end of the even-split history, so every run prints the same numbers. Each run adds new revisions to the playbook; that is the history you are here to look at.

## What to look for

- The chart. Even-split weeks sit around 11 to 14% expected reply rate. Thompson weeks sit around 14 to 18%. The best possible, with perfect knowledge, is about 19%. Over weeks 5 to 16 that is roughly 38 more replies than the even split, and about 28 short of perfect: the price of still learning.
- The "realised" column jumps around (10% one week, 21% another) while the expected rate moves smoothly. A single week's reply rate is mostly noise at this volume; do not rewrite the playbook because of one Friday.
- The leaders line. The mid-market leader settles on `leader-hired:mandate:linkedin` early and its P(best) climbs past 95%. The boutique leader wobbles between `pain-post:echo:linkedin` and `pain-post:echo:email` (two good arms are hard to tell apart) before settling. Both match the hidden truth by week 16.
- The conflict line in week 5, and Kai's note in the playbook's `## Team notes` afterwards.
- The allocation table on the playbook page. Shares follow supply as well as preference: if only so many accounts posted about scattered context this week, the rest of capacity goes to the best arm for the accounts that are left.

## Trade-offs

- **It optimises what you count.** Replies here; meetings or pipeline would be better if you can label them. A bandit will happily find the arm that gets the most "not interested".
- **It assumes the world holds still.** Reply rates drift. The floor keeps a little exploration going; for real use, also down-weight old weeks (for example, multiply old counts by 0.9 each week) so the posteriors can move.
- **Batching blunts it.** Real teams plan a week at a time, so the loop learns weekly, not per send. That is the right trade for a human review step, and it is why the convergence takes a quarter, not a week.
- **The guardrails cost replies.** The floor spends up to 8 drafts a week on arms that are probably worse, and the cooldown leaves some good accounts alone. Both are deliberate: they protect against a wrong early belief and against hammering the same people.
- **When not to use it:** at low volume (the posteriors barely move), when you change the copy every week (the arms are not the same arms), or when a single strategic account matters more than the average.
