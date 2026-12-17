# 04 · Calibration

A decision model hands you probabilities. Whether p = 0.8 means "right eight times in ten" is an empirical question, per question, and you answer it with labels. This exercise collects reviewer labels as metadata, measures reliability, and proposes thresholds. It never changes `policy/thresholds.json` itself.

## Run

```sh
./04-calibration/review.sh                    # rehearse the reviewers (audit 25% of the auto band)
./04-calibration/calibrate.sh                 # measure and tune on the calib split
./04-calibration/calibrate.sh --split test    # check the proposal on held-out tickets
THRESHOLDS_FILE=out/thresholds.proposed.json ./01-triage/triage.sh --reband
cp out/thresholds.proposed.json policy/thresholds.json   # only if you agree with the diff
```

## How it works

**Labels.** In production, reviewers see every ticket in the review and abstain bands, and write `review-route` and `review-urgent` next to the model's answer. In the rehearsal, `review.sh` copies the held-out gold label. That sample is biased: it is exactly where the model was unsure. So reviewers also audit a random 25% of the auto band, and each label carries `review-weight`, one over its chance of being picked. An audited auto ticket stands in for four.

**Metrics** (`lib/metrics.jq`):

- **Brier score**: the mean squared gap between probability and outcome. 0 is perfect; always saying 0.5 scores 0.25.
- **Expected calibration error (ECE)**: the weighted mean gap between stated probability ("said") and observed rate ("right") across bins.
- **Reliability table**: per bin, `#` is the observed rate and `|` is where the stated probability puts it. Calibrated means the bar ends at the line.

Route is measured as top-label calibration (is the top answer right?). Urgent is measured as p(yes) against the label.

**Tuning** (targets in `policy/thresholds.json` under `tuning`):

- `route.auto`: the lowest threshold whose precision on labelled tickets is at least 95%, with at least 8 tickets above it.
- `urgent.yes`: the lowest p(yes) at which paging is right at least 80% of the time.
- `urgent.no`: the highest p(yes) below which at most 2% of tickets were actually urgent.

The route review/abstain line is not tuned here: whether a weak suggestion helps or anchors a reviewer is a question about reviewers, not labels.

## What to look for

- **Same confidence, different meaning.** The line comparing answers stated at 0.6 to 0.8: in the mock, `urgent` is right far more often than `route` at the same number. A single global cutoff on "confidence" would be wrong for at least one of them. This is why Google's guidance says to tune per question type, and why the critics say confidence alone adds nothing.
- **The weighted and unweighted numbers.** "Review band only, unweighted" is what you would measure if you skipped the audit.
- **What tuning buys, and what it costs.** In the rehearsal, route can be automated more at the same precision, while `urgent.no` has to tighten: the cautious day-one cutoff was auto-closing tickets that were in fact urgent. Calibration is not only about automating more; sometimes it finds a hole.
- **`--split test`.** The same thresholds on tickets they were not tuned on. With a few dozen labels per split, expect the numbers to wobble. If they wobble a lot, you need more labels before you move a threshold.
- **Re-band.** `--reband` applies new thresholds to stored probabilities. No model call, and every ticket's `thresholds` key changes, so you can tell which policy put it where.
- `reef-decisions/calibration/triage-calib` in Coconut. One page, rewritten each run; `coco page versions` is the calibration history.

## Trade-offs

- Gold labels are free in a rehearsal. Real labels cost reviewer time, and reviewers disagree. Budget for both.
- Small bins lie. Five bins over 76 labels is coarse; more bins over the same labels is noise. `min_n` stops tuning on a handful of tickets.
- Thresholds hide drift: a model update or a new kind of request can move every probability. Re-run calibration on fresh labels after either.
- Recalibrating the probabilities themselves (Platt scaling, isotonic regression) is the next step up. Moving thresholds is simpler, keeps the raw outputs, and is enough when all you do is band.
