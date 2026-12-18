"""The data shapes every exercise passes around.

An Observation is one cell (or one honest "this cell is empty") with enough
provenance to find it again: file, sha256 of the file bytes, sheet, A1 cell.
A Fact is an Observation picked as support for one evidence record.
"""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, Field

Kind = Literal["number", "text", "censored", "error", "empty"]


class Observation(BaseModel):
    file: str
    sha256: str
    sheet: str
    sheet_hidden: bool = False
    cell: str                      # A1 reference of the value cell, e.g. "B9"
    kind: Kind
    value: float | None = None     # numbers only; censored values keep the limit here
    text: str | None = None        # the raw text when the cell is not a plain number
    qualifier: str | None = None   # "<" or ">" for censored values like "<LOQ" or ">10000"
    unit: str | None = None
    measure: str                   # normalized name, e.g. "assay_pct_lc"
    assay: str                     # potency, stability, quality, solubility, selectivity, plate, notebook
    compound: str | None = None
    context: dict[str, str | float | int | None] = Field(default_factory=dict)
    formula: str | None = None     # formula text when the cell holds one; value is the cached result
    header_cells: list[str] = Field(default_factory=list)

    @property
    def ref(self) -> str:
        return f"{self.sheet}!{self.cell}"


class TableInfo(BaseModel):
    sheet: str
    range: str
    header_row: int | None = None
    orientation: Literal["rows", "columns", "grid", "key-value"] = "rows"
    note: str = ""


class SheetInfo(BaseModel):
    name: str
    state: str                     # visible, hidden, veryHidden
    dimensions: str
    parsed: bool
    note: str = ""


class WorkbookReport(BaseModel):
    file: str
    sha256: str
    layout: str
    assay: str
    sheets: list[SheetInfo]
    tables: list[TableInfo]
    observations: list[Observation]
    notes: list[str] = Field(default_factory=list)


class Fact(BaseModel):
    """One cell an evidence record leans on. `role` names it for the claim writer."""

    ref: str                       # "Sheet!B9"
    role: str                      # e.g. "t0", "last", "spec", "condition", "rep1"
    label: str                     # human label built from header cells
    value: float | None = None
    text: str | None = None
    unit: str | None = None
    formula: str | None = None
    context: bool = False          # headers, specs and labels: cited, but not the measured data

    def display(self) -> str:
        if self.text is not None:
            return self.text
        if self.value is None:
            return "(empty)"
        return format_number(self.value)


def format_number(value: float) -> str:
    """Shortest honest rendering: 99.1 stays 99.1, 80.0 becomes 80, 8.0333 becomes 8.03."""
    if float(value).is_integer():
        return str(int(value))
    text = f"{value:.4g}" if abs(value) < 1000 else f"{value:.1f}"
    return text.rstrip("0").rstrip(".") if "." in text and "e" not in text else text
