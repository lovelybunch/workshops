# 02 · Evidence records

## What it shows

Observations become **evidence**: one claim, backed by named cells, about one proposition such as "CRL-0420 drug substance is stable under ICH storage conditions". The split of work:

| Step | Who | Where |
| --- | --- | --- |
| Pick the cells, the proposition, direction (supports, contradicts, inconclusive) and strength | Code | `shared/evidence.py` |
| Word the claim in one or two sentences | Claude, or the offline mock | `shared/claims.py` |
| Check every number in the claim against the cited cells | Code | `claims.check()` |
| Land the page with provenance metadata | `coco page put` | `shared/pages.py` |

Each evidence page is a typed record (template `evidence`) with `claim`, `direction`, `strength`, `assay`, `compound`, `source-file`, `sheet`, `range`, `citation`, `sha256` and `qc-status` in metadata. The body has a table of every cited cell, the QC flags, and links to `entities/compound/<code>` and to the `assay-run` page of its workbook.

## Run it

```sh
python 02-evidence-records/land.py --dry-run
python 02-evidence-records/land.py
python 02-evidence-records/land.py
python 02-evidence-records/land.py --writer sloppy --force
```

## What to look for

- The second run prints `unchanged 34`: no new versions and no model calls. Each page stores a `fingerprint` of what it asserts; one `coco query --filter fingerprint:exists` tells the pipeline what is already there.
- `--writer sloppy` swaps two digits in one measured value per claim, the way a tired human or a model might. Every page is blocked with the number that failed, and the previous versions stay as they were. The script exits non-zero.
- In your space, open `entities/compound/CRL-0420`, follow a link to an evidence page, then to its assay run. `npx coco records list <space> evidence` lists them as data.

## Trade-offs

- The number check allows rounding to the precision written (`8.0` for `8.0333`), so `100` would pass for `99.6`. Tighten it if that matters to you; it is one line.
- The check sees numbers, not meaning. "Assay rose" when it fell passes. That is why direction comes from code, not from the model.
- Fingerprints skip re-wording unchanged evidence, which saves model calls, but a hand edit to a page body goes unnoticed until its cells change. Treat these pages as generated.
- The `sha256` lives in metadata, not in the body, so a new file revision with the same cited cells moves only that key (see exercise 04).
- The mock writes templated sentences. With `CLAUDE_PROVIDER=anthropic` the sentences read better and cost a call per new or changed record; the gate is the same.
