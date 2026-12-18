# 01 · Triage

Every request that reaches the Coconut Cove ops desk gets two typed questions:

- `route` (choice): housekeeping, maintenance, kitchen, boats, front-desk, or `other`, the fallback that means "a person should read this".
- `urgent` (yes/no): does it need someone on site within the hour?

The answers become three bands, and the bands become metadata on the ticket.

## Run

```sh
./01-triage/triage.sh               # every ticket without a route
./01-triage/triage.sh --limit 10    # the first ten (handy on a paid provider)
./01-triage/triage.sh --redo        # decide again, even tickets that have a route
./01-triage/triage.sh --reband      # new thresholds over stored probabilities, no model calls
```

The script is five steps, each a pipeline you can lift out and run on its own:

1. `coco query --filter template=ticket --filter route:missing`: what needs a decision.
2. `coco page get --json`, six at a time: the evidence.
3. `decide --spec ... --jsonl`: one request per ticket, both questions in it.
4. `lib/policy.jq` with `policy/thresholds.json`: probabilities to bands.
5. `coco meta patch`: route, probabilities, bands and provenance onto the ticket.

## What to look for

- The second run says "0 ticket(s) without a route". The decisions are data now.
- The human queue is a query: `coco query --space reef-decisions --filter band=review`. The boathouse's own list is `--filter route=boats --filter band=auto`.
- `route-probs` keeps the full distribution, not just the winner, so later exercises can re-band and re-score without asking again.
- The ticket template's schema lists the route options. If a model (or a typo in a spec) produced a team that does not exist, `coco meta patch` would refuse it with exit code 2. The record type is a second guard on the answer space.
- `coco meta history reef-decisions/tickets/t-001` shows every write with its author and time. `--redo` adds to that history instead of replacing it.

## Bands

| Band | Route | Urgent |
| --- | --- | --- |
| auto | top probability at or above `auto`, and not `other` | p(yes) at or above `yes`, or at or below `no` |
| review | between `review` and `auto`, or `other` | between `no` and `yes` |
| abstain | below `review`: no suggestion, a person routes it from scratch | (none) |

A ticket's `band` is the worst of its two. The starting thresholds are deliberately cautious; most of the queue goes to people on day one.

## Trade-offs

- One request per ticket keeps each answer independent and easy to retry, but repeats the instructions every time. Exercise 02 shows the opposite choice.
- Abstaining hides a weak suggestion so it cannot anchor the reviewer. Whether that helps depends on your reviewers, not on the model; measure it.
- An urgent ticket that also abstains on route still needs someone now. A real desk would page on `urgent` alone; here the bands are kept simple.
