# 03 · QC gate

## What it shows

`shared/qc.py` is a list of small rules over observations. Each returns flags with a rule name, a severity (`hold` or `note`), the exact cells, and a message. An evidence record whose cited cells touch a `hold` flag lands with `qc-status=hold`.

| Rule | Severity | Catches here |
| --- | --- | --- |
| `unit-mismatch` | hold | Buffer C measured in µg/mL, other buffers in ng/mL |
| `formula-unit-mismatch` | hold | `Summary!B4` under an ng/mL header takes `MAX()` of µg/mL cells |
| `duplicate-sample-id` | hold | `SOL03-B-R2` on two rows |
| `out-of-spec` | hold | 40°C/75% RH at 6 M: assay, impurities and water |
| `replicate-outlier` | hold | CRL-0431 replicate 2, more than 3x from the median |
| `error-value`, `missing-value` | hold | `#DIV/0!`, `#VALUE!` and a blank IC50 in the dump |
| `reads-held-cell` | hold | Any formula that reads a held cell, followed until nothing changes |
| `censored-value`, `non-numeric`, `hidden-sheet`, `ambiguous-date` | note | `<LOQ`, `OVRFLW`, the hidden draft sheet, `01/07/2026` |

The review queue is a metadata query, and a review is a metadata patch.

## Run it

```sh
python 03-qc-gate/qc_report.py                  # offline
python 03-qc-gate/review_queue.py
python 03-qc-gate/review.py release evidence/CRL-0431/potency/tdk1-ic50 --by "N. Okafor" \
  --note "Rep 2 flagged for repeat; mean kept as reported."
python 02-evidence-records/land.py              # the release survives a re-run
```

## What to look for

- Eight held records, and next to each the lab notebook comment for the same file. The comment explains the problem (the Buffer C units came off the instrument PC in µg/mL), but it changes nothing by itself.
- After `review.py`, the record reads `qc-status=released` with `reviewed-by` and `review-note`, and still has one version. The compound and assay-run pages pick up the new status on the next run.
- A release lasts until the cited cells change. Then the fingerprint changes, the page gets a new version, and `qc-status` goes back to what the rules say.

## Trade-offs

- Rules are easy to read and audit, and they only catch what someone thought of. They are a floor, not a validated QC system.
- `out-of-spec` on accelerated stability is a real result, not a data error. Holding it means "a person decides how to use this", which is the point of a gate.
- The outlier rule (3x from the median on a log scale) suits triplicate IC50s. Pick rules per assay with the people who run it.
- A model could read the notebook comments and suggest which flag explains which. Keep that as advice to the reviewer; do not let it flip `qc-status`.
