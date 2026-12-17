"""Exercise 01, the anti-pattern: paste a sheet into a model and let it re-type the numbers.

    python 01-read-messy-excel/retype_trap.py

The stability sheet is flattened to text (what a copy-paste into a chat gives you)
and a model is asked to return the table as JSON. Then every value is compared
with the cell it claims to come from.

With CLAUDE_PROVIDER=mock (the default) a scripted transcriber makes the slips
copy-paste invites: the merged condition header lands on one column only, <LOQ
becomes 0, two digits trade places. With CLAUDE_PROVIDER=anthropic, Claude does
the transcription and may well get it all right. Either way, you only know by
comparing against the cells, and once you are reading the cells in code, you
do not need the model to copy them.
"""

from __future__ import annotations

import json
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from openpyxl import load_workbook  # noqa: E402
from pydantic import BaseModel  # noqa: E402

from shared.claims import FALLBACK_BETA  # noqa: E402
from shared.env import WORKBOOKS, settings  # noqa: E402
from shared.parsers import parse_workbook  # noqa: E402

FILE = WORKBOOKS / "STB-0420-01_stability.xlsx"


class Row(BaseModel):
    condition: str      # e.g. "25C/60%RH"
    timepoint: str      # e.g. "6 M"
    attribute: str      # "assay", "total impurities" or "water"
    value: str          # as printed in the sheet


class Table(BaseModel):
    rows: list[Row]


def flatten(path: Path) -> str:
    """What you get when you select the sheet and paste it: tabs, no merges, no cell refs."""
    ws = load_workbook(path, data_only=True)["Stability data"]
    return "\n".join("\t".join("" if v is None else str(v) for v in row) for row in ws.iter_rows(values_only=True))


def mock_transcribe(text: str) -> Table:
    """A scripted transcriber with three typical slips."""
    rows = []
    lines = [line.split("\t") for line in text.splitlines()]
    header = next(i for i, cells in enumerate(lines) if cells[0] == "Timepoint")
    for cells in lines[header + 2: header + 6]:
        for i, attribute in enumerate(["assay", "total impurities", "water"] * 2):
            # Slip 1: the merged header text sits in B4 and E4 only, so only those columns get a condition.
            condition = "25C/60%RH" if i < 3 else ("40C/75%RH" if i == 3 else "unknown")
            value = cells[1 + i]
            if value == "<LOQ":
                value = "0"                      # Slip 2: a censored value becomes a number
            if value == "93.8":
                value = "98.3"                   # Slip 3: two digits trade places
            rows.append(Row(condition=condition, timepoint=cells[0], attribute=attribute, value=value))
    return Table(rows=rows)


def claude_transcribe(text: str) -> Table:
    import anthropic

    s = settings()
    response = anthropic.Anthropic().beta.messages.parse(
        model=s.claude_model, max_tokens=8000, betas=[FALLBACK_BETA], fallbacks="default",
        output_config={"effort": "low"}, output_format=Table,
        messages=[{"role": "user", "content":
                   "Transcribe this pasted stability table into rows. Condition like 25C/60%RH, "
                   "attribute one of assay, total impurities, water. Value exactly as printed.\n\n" + text}],
    )
    if response.stop_reason == "refusal" or response.parsed_output is None:
        raise SystemExit(f"no transcription (stop_reason {response.stop_reason})")
    return response.parsed_output


def main() -> None:
    text = flatten(FILE)
    print("What the model sees (pasted, tab separated):\n")
    print(text)
    provider = settings().claude_provider
    table = claude_transcribe(text) if provider == "anthropic" else mock_transcribe(text)

    truth = {}
    names = {"assay_pct_lc": "assay", "total_impurities": "total impurities", "water": "water"}
    for o in parse_workbook(FILE).observations:
        if o.measure in names:
            truth[(o.context["condition"], o.context["timepoint"], names[o.measure])] = o
    print(f"\nTranscribed by {provider}: {len(table.rows)} rows. Checking each against its cell:\n")
    wrong = 0
    for row in table.rows:
        o = truth.get((row.condition, row.timepoint, row.attribute))
        if o is None:
            wrong += 1
            print(f"  ?? {row.condition:10} {row.timepoint:4} {row.attribute:17} {row.value!r}: no such cell")
            continue
        expected = o.text if o.text is not None else f"{o.value:g}"
        if row.value.strip() != expected and not _same_number(row.value, o.value):
            wrong += 1
            print(f"  XX {o.ref:20} {row.attribute:17} cell shows {expected!r}, transcribed {row.value!r}")
    print(f"\n{wrong} of {len(table.rows)} transcribed values do not match their cells.")
    print("The parser in shared/parsers.py read all of them exactly, with cell refs, in milliseconds.")
    print(json.dumps({"mismatches": wrong, "rows": len(table.rows)}))


def _same_number(text: str, value: float | None) -> bool:
    try:
        return value is not None and abs(float(text) - value) < 1e-9
    except ValueError:
        return False


if __name__ == "__main__":
    main()
