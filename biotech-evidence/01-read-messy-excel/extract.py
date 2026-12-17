"""Exercise 01: read every workbook with a layout-specific parser, emit observations.

    python 01-read-messy-excel/extract.py                      # summary per workbook
    python 01-read-messy-excel/extract.py --show STB-0420-01_stability.xlsx
    python 01-read-messy-excel/extract.py --formulas           # cached values vs formula text
    python 01-read-messy-excel/extract.py --include-hidden     # also read hidden sheets

Writes out/observations.jsonl: one line per cell, with file, sha256, sheet and A1 cell.
No network, no model.
"""

from __future__ import annotations

import argparse
import sys
from collections import Counter
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from openpyxl import load_workbook  # noqa: E402

from shared.env import OUT, WORKBOOKS  # noqa: E402
from shared.parsers import parse_all  # noqa: E402


def summary(reports) -> None:
    for r in reports:
        kinds = Counter(o.kind for o in r.observations)
        print(f"\n{r.file}  [{r.layout}]  sha256 {r.sha256[:12]}")
        for s in r.sheets:
            mark = "parsed" if s.parsed else "skipped"
            print(f"  sheet {s.name!r:28} {s.state:8} {s.dimensions:8} {mark}{': ' + s.note if s.note else ''}")
        for t in r.tables:
            print(f"  table {t.sheet}!{t.range:10} {t.orientation:9} header row {t.header_row or '-'}  {t.note}")
        print("  observations: " + ", ".join(f"{k} {v}" for k, v in sorted(kinds.items())))


def show(reports, name: str) -> None:
    for r in reports:
        if r.file != name:
            continue
        for o in r.observations:
            shown = o.text if o.text is not None else o.value
            extra = {k: v for k, v in o.context.items() if v is not None and k not in {"spec_cell"}}
            print(f"{o.ref:26} {o.kind:8} {str(shown):12} {o.unit or '':9} {o.measure:22} "
                  f"{o.compound or '':9} {extra}{'  ' + o.formula if o.formula else ''}")
        return
    raise SystemExit(f"no workbook named {name!r}")


def formulas() -> None:
    """The same cells, read two ways."""
    path = WORKBOOKS / "DR-TDK1_IC50_summary.xlsx"
    values, texts = load_workbook(path, data_only=True), load_workbook(path)
    print(f"{path.name}, sheet Summary, row 5 (CRL-0420):")
    for col in "BCDEFH":
        ref = f"{col}5"
        print(f"  {ref}: data_only=True -> {values['Summary'][ref].value!r:22} data_only=False -> {texts['Summary'][ref].value!r}")
    print("\nCached values exist because a spreadsheet app computed them. A file written by a script\n"
          "(openpyxl, pandas) has formulas but no cached values: data_only=True then reads None.")


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--show", metavar="FILE", help="print every observation of one workbook")
    parser.add_argument("--formulas", action="store_true", help="compare cached values with formula text")
    parser.add_argument("--include-hidden", action="store_true")
    args = parser.parse_args()
    if args.formulas:
        return formulas()
    reports = parse_all(WORKBOOKS, include_hidden=args.include_hidden)
    if args.show:
        return show(reports, args.show)
    summary(reports)
    OUT.mkdir(exist_ok=True)
    target = OUT / "observations.jsonl"
    with target.open("w") as fh:
        for r in reports:
            for o in r.observations:
                fh.write(o.model_dump_json() + "\n")
    total = sum(len(r.observations) for r in reports)
    print(f"\n{total} observations from {len(reports)} workbooks -> {target.relative_to(OUT.parent)}")


if __name__ == "__main__":
    main()
