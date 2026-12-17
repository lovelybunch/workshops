# 04 · Ask the evidence

## What it shows

**Asking.** `ask.py` answers a question in three steps:

1. **Plan**: the question becomes metadata filters (`compound`, `assay`, `condition`) and a few search words. Claude does this with structured output; the mock uses regexes.
2. **Retrieve**: `coco query --filter compound=CRL-0420 --filter assay=stability` for the structured part, `coco search` for the words. Coconut search is plain full-text, so each evidence page carries a "Search terms" row (`25C`, `60RH`, `6 months`).
3. **Answer**: grouped into support that passed QC (or was released), contradicting or inconclusive evidence, held evidence, and related evidence under other conditions. Each line cites `file!sheet!range` and the page version. The answer is then checked: citations must be retrieved records, numbers must appear in their claims.

**Revising.** `revise.py` swaps in rev B of the stability workbook, where one cell changed (25°C, 6 M total impurities: 0.42 to 0.46), and re-runs the pipeline.

## Run it

```sh
python 04-ask-the-evidence/ask.py "What supports the claim that CRL-0420 is stable at 25C for 6 months?"
python 04-ask-the-evidence/ask.py "How potent is CRL-0431 against TDK1?"
python 04-ask-the-evidence/revise.py
python 04-ask-the-evidence/revise.py             # again: nothing to do
python 04-ask-the-evidence/revise.py --restore
```

## What to look for

- The stability answer lists three 25°C records as support, and the three 40°C records separately, on hold for out-of-spec results. Answering "yes, stable" from the 25°C rows alone would be true and incomplete.
- After `revise.py`: the file's sha256 changes; the impurity record gets version 2 with the note `source changed: sha256 4152f1956b45 -> 95be5bd0f7af`; the five other stability records only get a new `sha256` (same version); the assay-run page gets a new version. No duplicate pages.
- `npx coco page versions <space>/evidence/CRL-0420/stability/25c-60rh-total-impurities` shows the history, and `npx coco page get ... --version 1` shows the old claim.

## Trade-offs

- Identity comes from the file name, sheet and evidence key, not from the sha256. Rename a workbook and you get new pages; keep a stable file id if your files move around.
- The sha256 proves which bytes a claim came from. It does not prove the bytes are right: that is what QC and review are for.
- The mock planner only knows the words it was written for. A real planner handles phrasing it has not seen, at the cost of one more model call per question.
- For "which records are in state X" questions, the metadata query does the work. Search helps when the question uses words that only appear in claims.
