# 05 · Ensemble, abstention and cost

Is the decision model worth paying for? This exercise compares four ways of routing the same held-out tickets, then puts a price on each.

| Method | Where its answer comes from | Calls |
| --- | --- | --- |
| decision model | the stored answers from exercise 01 | none: they are metadata now |
| LLM judge | `decide --judge`: one label plus a verbal confidence, 0 to 100 | one per ticket, once (`judge-route` is stored) |
| keyword rule | the option keywords from `specs/triage.json`, first hit wins, in `jq` | none |
| agree | automate only if the decision model is confident and the keyword rule picks the same team | none |

## Run

```sh
./05-ensemble-cost/compare.sh
JUDGE_PROVIDER=claude ./05-ensemble-cost/compare.sh     # a real judge (needs ANTHROPIC_API_KEY)
```

## How it works

1. Read every ticket with a gold label and a stored decision (`coco query`).
2. Judge the ones without a `judge-route`, and write the judge's answers back.
3. Run the keyword rule in `jq` and write `keyword-route` and `keyword-urgent` back.
4. For each method, tune the threshold on the `calib` split for 95% precision, then measure on `test`: accuracy, how much gets automated, precision, Brier score.
5. Price 1,000 tickets: model tokens, reviewer minutes for everything not automated, and the cost of each wrong automatic action, from `policy/costs.json`.
6. Pick the cheapest, say whether the model beat the keyword rule, and save a scorecard page in Coconut.

## What to look for

- **Accuracy is not the point.** The question is how much you can automate at the precision you need. A method with no usable confidence (the keyword rule, and here the judge's coarse verbal scores) cannot clear 95% precision on calib, so it automates nothing and everything goes to people.
- **Reviewer time dominates.** With the illustrative costs, model spend is cents per thousand and reviews are hundreds. That is why calibration (exercise 04) matters more than the price per token.
- **The urgent table.** The keyword rule ties the decision model on this set, and the verdict says so: drop that question or keep it only as a second opinion. Not every question deserves a model.
- **Agree** trades coverage for safety. It automates less than the decision model alone, but a disagreement is a cheap, explainable reason to send a ticket to a person.

## Honest limits

- Mock numbers rehearse the method. They say nothing about how real decision models, judges or classifiers compare. The Red Hat benchmark mentioned in the main README argued decision models do not reliably beat LLM judges or trained classifiers; run this with real providers on your own traffic before you take a side.
- 40 test tickets give wide error bars. Treat a few points of difference as a tie.
- `policy/costs.json` holds made-up numbers, including the model prices. Replace them with your contract prices and your own review costs.
- A trained classifier is missing from the line-up. With a few thousand labels it is often the cheapest of all; this workshop stops at what fits in `jq`.
