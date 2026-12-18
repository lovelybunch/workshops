# 01 · Read messy Excel honestly

## What it shows

Seven workbooks, seven layouts. `shared/parsers.py` has one small parser per layout, chosen by file name, and refuses files it does not recognize. Each parser knows where its layout keeps headers, units and values, and emits **observations**: one per cell, with file, sha256, sheet, A1 cell, kind (`number`, `text`, `censored`, `error`, `empty`), unit, and context such as condition or replicate.

Things to notice in the code:

- **Merged headers.** `25°C / 60% RH` sits in `B4` but covers `B4:D4`. `merged_value()` reads the anchor cell for every column under it.
- **Formulas and cached values.** `load_workbook(data_only=True)` returns what Excel last saved; `data_only=False` returns the formula. The parsers open both, keep the cached value and record the formula next to it.
- **Hidden sheets.** Skipped by default and reported, never silently mixed in.
- **Text that looks like numbers.** `<LOQ` and `>10000` are censored values, not 0 and 10000. `99.6 %` is a number with a unit. `OVRFLW` and `n.d.` stay text.
- **Transposed tables.** In the dump, field names run down column A and compounds run across.

## Run it

```sh
python 01-read-messy-excel/extract.py
python 01-read-messy-excel/extract.py --show STB-0420-01_stability.xlsx
python 01-read-messy-excel/extract.py --formulas
python 01-read-messy-excel/extract.py --include-hidden
python 01-read-messy-excel/retype_trap.py
```

## What to look for

- The summary lists every sheet with its state and whether it was parsed. `Buffer B draft (old)` is hidden and skipped; `Sheet1` is empty.
- `--formulas` shows `E5` as `8.0333...` one way and `=AVERAGE(B5:D5)` the other.
- `retype_trap.py` flattens the stability sheet the way copy-paste does and has a "model" transcribe it. The mock makes three common slips: the merged header lands on one column, `<LOQ` becomes `0`, and `93.8` becomes `98.3`. The last one is the out-of-spec result, now looking fine.

## Trade-offs

- With `CLAUDE_PROVIDER=anthropic`, Claude may transcribe the table perfectly. The point stands: you only know by comparing every value with its cell, and once you read the cells in code you no longer need the model to copy them. Use the model for words, not for numbers.
- A parser per layout breaks when a layout changes. That is a feature: it fails loudly (`UnknownLayout`, a missing header row) instead of reading the wrong column.
- `formula_refs()` is a regex that handles these files, not a full Excel formula parser. Use a real tokenizer (`openpyxl.formula.Tokenizer`) for anything wider.
- A file written by a script, not saved by a spreadsheet app, has formulas without cached values. The parsers report those cells as empty rather than guessing; recompute them in a spreadsheet app first, or evaluate the formulas yourself.
