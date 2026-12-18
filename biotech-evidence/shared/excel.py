"""Low-level, layout-agnostic helpers for reading Excel honestly with openpyxl."""

from __future__ import annotations

import datetime as dt
import hashlib
import re
from pathlib import Path
from typing import Any

from openpyxl import load_workbook
from openpyxl.utils import get_column_letter, range_boundaries
from openpyxl.workbook.workbook import Workbook
from openpyxl.worksheet.worksheet import Worksheet

ERRORS = {"#DIV/0!", "#VALUE!", "#REF!", "#N/A", "#NAME?", "#NUM!", "#NULL!"}
UNIT_ALIASES = {"ug/ml": "µg/mL", "µg/ml": "µg/mL", "ng/ml": "ng/mL", "mg/ml": "mg/mL"}


def sha256_file(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def open_both(path: Path) -> tuple[Workbook, Workbook]:
    """Two views of one file: cached values (data_only=True) and formulas (data_only=False).

    data_only=True gives what Excel last computed and saved. If no spreadsheet
    app ever computed the file (a script wrote it), formula cells read as None.
    data_only=False gives the formula text instead of a number.
    """
    return load_workbook(path, data_only=True), load_workbook(path, data_only=False)


def a1(row: int, col: int) -> str:
    return f"{get_column_letter(col)}{row}"


def a1_range(r1: int, c1: int, r2: int, c2: int) -> str:
    start, end = a1(r1, c1), a1(r2, c2)
    return start if start == end else f"{start}:{end}"


def cells_in(rng: str) -> set[str]:
    """Expand "B4:C5" into {"B4", "B5", "C4", "C5"}."""
    c1, r1, c2, r2 = range_boundaries(rng)
    return {a1(r, c) for r in range(r1, r2 + 1) for c in range(c1, c2 + 1)}


def merged_anchor(ws: Worksheet, row: int, col: int) -> tuple[int, int]:
    """For a cell inside a merged range, the top-left cell that holds the value."""
    for rng in ws.merged_cells.ranges:
        if rng.min_row <= row <= rng.max_row and rng.min_col <= col <= rng.max_col:
            return rng.min_row, rng.min_col
    return row, col


def merged_value(ws: Worksheet, row: int, col: int) -> Any:
    r, c = merged_anchor(ws, row, col)
    return ws.cell(r, c).value


def split_unit(header: str) -> tuple[str, str | None]:
    """"Assay (% LC)" -> ("Assay", "% LC"); "Hill slope" -> ("Hill slope", None)."""
    match = re.match(r"^(.*?)\s*\(([^()]*)\)\s*$", str(header).strip())
    if not match:
        return str(header).strip(), None
    return match.group(1).strip(), normalize_unit(match.group(2).strip())


def normalize_unit(unit: str | None) -> str | None:
    if unit is None:
        return None
    return UNIT_ALIASES.get(unit.lower().replace(" ", ""), unit)


def slug(text: str) -> str:
    text = text.replace("°", "").replace("µ", "u").replace("%", "pct")
    return re.sub(r"[^a-z0-9]+", "_", text.lower()).strip("_")


NUM_WITH_UNIT = re.compile(r"^\s*([<>]?)\s*(-?\d+(?:\.\d+)?)\s*(.*?)\s*$")


def classify(value: Any) -> dict[str, Any]:
    """Turn a raw cell value into kind/value/text/qualifier/unit, without guessing.

    99.1           -> number
    "99.6 %"       -> number 99.6, unit "%", text kept
    "<LOQ"         -> censored, no value (the limit lives elsewhere in the sheet)
    ">10000"       -> censored, value 10000, qualifier ">"
    "#DIV/0!"      -> error
    "n.d.", "OVRFLW", "Conforms" -> text
    None           -> empty
    """
    if value is None or (isinstance(value, str) and not value.strip()):
        return {"kind": "empty"}
    if isinstance(value, bool):
        return {"kind": "text", "text": str(value)}
    if isinstance(value, (int, float)):
        return {"kind": "number", "value": float(value)}
    if isinstance(value, (dt.datetime, dt.date)):
        return {"kind": "text", "text": value.date().isoformat() if isinstance(value, dt.datetime) else value.isoformat()}
    text = str(value).strip()
    if text in ERRORS:
        return {"kind": "error", "text": text}
    if re.fullmatch(r"[<>]\s*LOQ|[<>]\s*LLOQ|BLQ", text, flags=re.I):
        return {"kind": "censored", "text": text, "qualifier": "<"}
    match = NUM_WITH_UNIT.match(text)
    if match:
        qualifier, number, unit = match.groups()
        unit = unit or None
        if qualifier:
            return {"kind": "censored", "text": text, "value": float(number), "qualifier": qualifier,
                    "unit": normalize_unit(unit)}
        if unit is None or re.fullmatch(r"%( \w+)?|%\s*\w+/\w+|ppm|kg|g|mg|s|C|nM", unit):
            return {"kind": "number", "value": float(number), "text": text, "unit": normalize_unit(unit)}
    return {"kind": "text", "text": text}


def parse_spec(text: str) -> dict[str, float]:
    """"95.0 - 105.0" -> low/high; "NMT 1.0" -> high; "NLT 98.5 % area" -> low."""
    text = str(text)
    if m := re.search(r"(-?\d+(?:\.\d+)?)\s*-\s*(-?\d+(?:\.\d+)?)", text):
        return {"low": float(m.group(1)), "high": float(m.group(2))}
    if m := re.search(r"NMT\s*(-?\d+(?:\.\d+)?)", text, flags=re.I):
        return {"high": float(m.group(1))}
    if m := re.search(r"NLT\s*(-?\d+(?:\.\d+)?)", text, flags=re.I):
        return {"low": float(m.group(1))}
    return {}


def parse_date(value: Any) -> dict[str, str | None]:
    """Dates as found: a real date, an ISO string, an ambiguous dd/mm or mm/dd, or a month."""
    if isinstance(value, dt.datetime):
        return {"date": value.date().isoformat(), "date_quality": "excel-date"}
    text = str(value).strip()
    if re.fullmatch(r"\d{4}-\d\d-\d\d", text):
        return {"date": text, "date_quality": "iso-text"}
    if m := re.fullmatch(r"(\d\d)/(\d\d)/(\d{4})", text):
        a, b, year = m.groups()
        if int(a) <= 12 and int(b) <= 12:
            return {"date": None, "date_quality": f"ambiguous ({text}: dd/mm or mm/dd?)"}
        day, month = (a, b) if int(a) > 12 else (b, a)
        return {"date": f"{year}-{month}-{day}", "date_quality": "text"}
    return {"date": None, "date_quality": f"month only ({text})"}


FORMULA_REF = re.compile(r"(?:'([^']+)'|([A-Za-z_][\w.]*))!\$?([A-Z]{1,3})\$?(\d+)(?::\$?([A-Z]{1,3})\$?(\d+))?")
LOCAL_REF = re.compile(r"(?<![!A-Za-z'])\$?([A-Z]{1,3})\$?(\d+)(?::\$?([A-Z]{1,3})\$?(\d+))?")


def formula_refs(formula: str, own_sheet: str) -> list[tuple[str, str]]:
    """Cells a formula reads, as (sheet, A1 range). Good enough for these files, not a parser."""
    refs: list[tuple[str, str]] = []
    rest = formula
    for m in FORMULA_REF.finditer(formula):
        sheet = m.group(1) or m.group(2)
        rng = f"{m.group(3)}{m.group(4)}" + (f":{m.group(5)}{m.group(6)}" if m.group(5) else "")
        refs.append((sheet, rng))
        rest = rest.replace(m.group(0), " ")
    rest = re.sub(r'"[^"]*"', " ", rest)  # ignore string literals like "yes"
    for m in LOCAL_REF.finditer(rest):
        rng = f"{m.group(1)}{m.group(2)}" + (f":{m.group(3)}{m.group(4)}" if m.group(3) else "")
        refs.append((own_sheet, rng))
    return refs
