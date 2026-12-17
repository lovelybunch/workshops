"""One deterministic parser per workbook layout.

Each parser knows where its layout keeps the header, the units and the values,
and emits Observations with exact A1 cells. Nothing here guesses a number: a
cell is read, classified (number, text, censored, error, empty) and passed on
with its provenance. When a layout is not recognized, `parse_workbook` refuses
instead of improvising.
"""

from __future__ import annotations

import re
from collections.abc import Callable
from pathlib import Path

from openpyxl.worksheet.worksheet import Worksheet

from .excel import (a1, a1_range, classify, merged_value, open_both, parse_date, parse_spec,
                    sha256_file, slug, split_unit)
from .model import Observation, SheetInfo, TableInfo, WorkbookReport


class UnknownLayout(ValueError):
    pass


class Ctx:
    """Shared state while one workbook is parsed."""

    def __init__(self, path: Path, assay: str, layout: str) -> None:
        self.path = path
        self.file = path.name
        self.sha = sha256_file(path)
        self.values, self.formulas = open_both(path)
        self.assay = assay
        self.layout = layout
        self.obs: list[Observation] = []
        self.tables: list[TableInfo] = []
        self.notes: list[str] = []
        self.parsed_sheets: set[str] = set()

    def ws(self, name: str) -> Worksheet:
        return self.values[name]

    def add(self, sheet: str, row: int, col: int, *, measure: str, compound: str | None = None,
            unit: str | None = None, header_cells: list[str] | None = None, **context) -> Observation:
        ws = self.values[sheet]
        raw = ws.cell(row, col).value
        formula_raw = self.formulas[sheet].cell(row, col).value
        formula = formula_raw if isinstance(formula_raw, str) and formula_raw.startswith("=") else None
        info = classify(raw)
        if formula and raw is None:
            # Formula with no cached value: the file was never computed by a spreadsheet app.
            info = {"kind": "empty", "text": "(formula never computed)"}
        obs = Observation(
            file=self.file, sha256=self.sha, sheet=sheet,
            sheet_hidden=ws.sheet_state != "visible", cell=a1(row, col),
            measure=measure, assay=self.assay, compound=compound,
            unit=info.pop("unit", None) or unit, header_cells=header_cells or [],
            formula=formula, context=context, **info,
        )
        self.obs.append(obs)
        self.parsed_sheets.add(sheet)
        return obs

    def report(self) -> WorkbookReport:
        sheets = []
        for ws in self.values.worksheets:
            hidden = ws.sheet_state != "visible"
            note = ""
            if hidden and ws.title not in self.parsed_sheets:
                note = "hidden sheet, not parsed (pass include_hidden=True to read it)"
            elif ws.max_row == 1 and ws.max_column == 1 and ws["A1"].value is None:
                note = "empty sheet"
            elif ws.title not in self.parsed_sheets:
                note = "no table this layout knows how to read"
            sheets.append(SheetInfo(name=ws.title, state=ws.sheet_state, dimensions=ws.dimensions,
                                    parsed=ws.title in self.parsed_sheets, note=note))
        return WorkbookReport(file=self.file, sha256=self.sha, layout=self.layout, assay=self.assay,
                              sheets=sheets, tables=self.tables, observations=self.obs, notes=self.notes)


def find_row(ws: Worksheet, first_cell: str, max_scan: int = 40) -> int:
    """The first row whose column A equals `first_cell` (case-insensitive)."""
    for row in range(1, min(ws.max_row, max_scan) + 1):
        value = ws.cell(row, 1).value
        if isinstance(value, str) and value.strip().lower() == first_cell.lower():
            return row
    raise UnknownLayout(f"{ws.title}: no row starting with {first_cell!r}")


def last_row(ws: Worksheet, start: int, col: int = 1) -> int:
    row = start
    while row + 1 <= ws.max_row and ws.cell(row + 1, col).value not in (None, ""):
        row += 1
    return row


# --- plate reader: metadata block, then a 12 x 8 grid -------------------------

def parse_plate(ctx: Ctx, include_hidden: bool) -> None:
    ws, layout = ctx.ws("Results"), ctx.ws("Layout")
    grid_title = find_row(ws, "Raw data (RLU)")
    meta = {}
    for row in range(1, grid_title):
        key, value = ws.cell(row, 1).value, ws.cell(row, 2).value
        if key and value is not None:
            meta[slug(str(key))] = str(value)
    header = grid_title + 1
    ctx.tables.append(TableInfo(sheet="Results", range=f"A1:B{grid_title - 2}", orientation="key-value",
                                note="instrument metadata block"))
    ctx.tables.append(TableInfo(sheet="Results", range=a1_range(header, 1, header + 8, 13),
                                header_row=header, orientation="grid", note="96-well plate, rows A-H, columns 1-12"))
    for r in range(8):
        row = header + 1 + r
        letter = ws.cell(row, 1).value
        for c in range(1, 13):
            label = str(layout.cell(2 + r, c + 1).value)
            role = "hi_ctrl" if label.startswith("HI") else "lo_ctrl" if label.startswith("LO") else "sample"
            compound, conc = None, None
            if role == "sample":
                m = re.match(r"(\S+) ([\d.]+) nM", label)
                compound, conc = (m.group(1), float(m.group(2))) if m else (None, None)
            ctx.add("Results", row, c + 1, measure="rlu", unit="RLU", compound=compound,
                    well=f"{letter}{c}", role=role, conc_nM=conc, plate=meta.get("plate_id"),
                    layout_cell=f"Layout!{a1(2 + r, c + 1)}", header_cells=[a1(header, c + 1), a1(row, 1)])
    ctx.parsed_sheets.add("Layout")


# --- dose-response summary: title rows, one header row, formula columns -------

def parse_dose_response(ctx: Ctx, include_hidden: bool) -> None:
    ws = ctx.ws("Summary")
    header = find_row(ws, "Compound")
    end = last_row(ws, header)
    ctx.tables.append(TableInfo(sheet="Summary", range=a1_range(header, 1, end, ws.max_column),
                                header_row=header, note=f"title rows 1-{header - 1} skipped"))
    measures = {"ic50 rep1": ("ic50", {"replicate": 1}), "ic50 rep2": ("ic50", {"replicate": 2}),
                "ic50 rep3": ("ic50", {"replicate": 3}), "mean ic50": ("ic50_mean", {}),
                "sd": ("ic50_sd", {}), "hill slope": ("hill_slope", {}), "n": ("n", {})}
    for col in range(2, ws.max_column + 1):
        label, unit = split_unit(ws.cell(header, col).value)
        measure, extra = measures[label.lower()]
        for row in range(header + 1, end + 1):
            ctx.add("Summary", row, col, measure=measure, unit=unit, compound=ws.cell(row, 1).value,
                    target="TDK1", header_cells=[a1(header, col)], **extra)
    notes = ctx.ws("Notes")
    for row in range(1, notes.max_row + 1):
        if notes.cell(row, 1).value:
            ctx.add("Notes", row, 1, measure="note")


# --- stability: merged condition headers over sub-headers with units ----------

def parse_stability(ctx: Ctx, include_hidden: bool) -> None:
    ws = ctx.ws("Stability data")
    top = find_row(ws, "Timepoint")
    sub = top + 1
    end = last_row(ws, sub + 1)
    spec_row = find_row(ws, "Specification")
    ctx.tables.append(TableInfo(sheet="Stability data", range=a1_range(top, 1, end, ws.max_column),
                                header_row=sub, note="two header rows: merged conditions over attributes"))
    for col in range(2, ws.max_column + 1):
        condition_text = merged_value(ws, top, col)            # merged: B4:D4 all read "25°C / 60% RH ..."
        m = re.match(r"(\d+)°C / (\d+)% RH", str(condition_text))
        condition = f"{m.group(1)}C/{m.group(2)}%RH" if m else str(condition_text)
        anchor_row, anchor_col = top, col
        for rng in ws.merged_cells.ranges:
            if rng.min_row <= top <= rng.max_row and rng.min_col <= col <= rng.max_col:
                anchor_col = rng.min_col
        label, unit = split_unit(ws.cell(sub, col).value)
        measure = {"Assay": "assay_pct_lc", "Total impurities": "total_impurities", "Water": "water"}[label]
        spec = parse_spec(ws.cell(spec_row, col).value)
        for row in range(sub + 1, end + 1):
            timepoint = str(ws.cell(row, 1).value)
            months = 0 if timepoint.upper() == "T0" else int(re.match(r"(\d+)", timepoint).group(1))
            ctx.add("Stability data", row, col, measure=measure, unit=unit, compound="CRL-0420",
                    condition=condition, timepoint=timepoint, months=months, lot="MAS-2611",
                    spec_cell=a1(spec_row, col), spec_low=spec.get("low"), spec_high=spec.get("high"),
                    header_cells=[a1(anchor_row, anchor_col), a1(sub, col), a1(row, 1)])
        ctx.add("Stability data", spec_row, col, measure=f"{measure}_spec", unit=unit, compound="CRL-0420",
                condition=condition, spec_low=spec.get("low"), spec_high=spec.get("high"))
    for row in range(spec_row + 1, ws.max_row + 1):
        text = ws.cell(row, 1).value
        if text and (m := re.search(r"LOQ.*?=\s*([\d.]+)", str(text))):
            ctx.add("Stability data", row, 1, measure="loq_total_impurities", loq=float(m.group(1)))
        elif text:
            ctx.add("Stability data", row, 1, measure="note")


# --- certificate of analysis: key-value block, then a test table -------------

def parse_coa(ctx: Ctx, include_hidden: bool) -> None:
    ws = ctx.ws("CoA")
    header = find_row(ws, "Test")
    end = last_row(ws, header)
    kv: dict[str, str] = {}
    for row in range(3, header):
        key = ws.cell(row, 1).value
        if key:
            obs = ctx.add("CoA", row, 2, measure=slug(str(key)), header_cells=[a1(row, 1)])
            kv[slug(str(key))] = obs.text or ""
    lot = kv.get("lot_number")
    compound = (kv.get("product") or "").split(" ")[0] or None
    ctx.tables.append(TableInfo(sheet="CoA", range=a1_range(3, 1, header - 1, 2), orientation="key-value"))
    ctx.tables.append(TableInfo(sheet="CoA", range=a1_range(header, 1, end, 4), header_row=header))
    for row in range(header + 1, end + 1):
        test = str(ws.cell(row, 1).value)
        spec_text = ws.cell(row, 3).value
        spec = parse_spec(spec_text)
        ctx.add("CoA", row, 4, measure=slug(test), compound=compound, lot=lot, test=test,
                method=ws.cell(row, 2).value, spec_text=spec_text, spec_cell=a1(row, 3),
                spec_low=spec.get("low"), spec_high=spec.get("high"),
                header_cells=[a1(header, 4), a1(row, 1)])
    for row in range(end + 1, ws.max_row + 1):
        if ws.cell(row, 1).value and ws.cell(row, 2).value:
            ctx.add("CoA", row, 2, measure=slug(str(ws.cell(row, 1).value)), header_cells=[a1(row, 1)])


# --- solubility: one sheet per buffer, a hidden draft, a formula summary -----

def parse_solubility(ctx: Ctx, include_hidden: bool) -> None:
    for ws in ctx.values.worksheets:
        if ws.sheet_state != "visible" and not include_hidden:
            ctx.notes.append(f"skipped hidden sheet {ws.title!r}")
            continue
        if ws.title == "Study info":
            for row in range(1, ws.max_row + 1):
                ctx.add(ws.title, row, 2, measure=slug(str(ws.cell(row, 1).value)), header_cells=[a1(row, 1)])
            ctx.tables.append(TableInfo(sheet=ws.title, range=f"A1:B{ws.max_row}", orientation="key-value"))
        elif ws.title == "Summary":
            ctx.tables.append(TableInfo(sheet=ws.title, range=f"A1:D{ws.max_row}", header_row=1))
            for row in range(2, ws.max_row + 1):
                buffer = ws.cell(row, 1).value
                for col in (2, 3, 4):
                    label, unit = split_unit(ws.cell(1, col).value)
                    ctx.add(ws.title, row, col, measure=slug(label), unit=unit, compound="CRL-0420",
                            buffer=buffer, header_cells=[a1(1, col), a1(row, 1)])
        else:
            header = find_row(ws, "Sample ID")
            end = last_row(ws, header)
            ctx.tables.append(TableInfo(sheet=ws.title, range=a1_range(header, 1, end, ws.max_column),
                                        header_row=header))
            for row in range(header + 1, end + 1):
                sample_id = ws.cell(row, 1).value
                for col in range(2, ws.max_column + 1):
                    label, unit = split_unit(ws.cell(header, col).value)
                    ctx.add(ws.title, row, col, measure=slug(label), unit=unit, compound="CRL-0420",
                            buffer=ws.title, sample_id=sample_id, row_range=a1_range(row, 1, row, ws.max_column),
                            header_cells=[a1(header, col), a1(row, 1)])


# --- lab notebook index: free text and dates in three formats ----------------

def parse_notebook(ctx: Ctx, include_hidden: bool) -> None:
    ws = ctx.ws("Index")
    headers = [str(ws.cell(1, c).value) for c in range(1, ws.max_column + 1)]
    ctx.tables.append(TableInfo(sheet="Index", range=a1_range(1, 1, ws.max_row, ws.max_column), header_row=1))
    comment_col = headers.index("Comments") + 1
    for row in range(2, ws.max_row + 1):
        record = {slug(h): ws.cell(row, c).value for c, h in enumerate(headers, start=1)}
        date = parse_date(record.pop("date"))
        ctx.add("Index", row, comment_col, measure="eln_comment",
                entry=record["entry"], scientist=record["scientist"], project=record["project"],
                title=record["title"], linked_file=record["linked_file"], date_cell=a1(row, 2), **date)


# --- the broken dump: empty sheet, transposed table, error-valued formulas ----

def parse_dump(ctx: Ctx, include_hidden: bool) -> None:
    ws = ctx.ws("selectivity")
    header = find_row(ws, "Compound")
    end = last_row(ws, header)
    width = max(c for c in range(1, ws.max_column + 1) if ws.cell(header, c).value)
    # Transposed: the field names run down column A, one record per column.
    ctx.tables.append(TableInfo(sheet="selectivity", range=a1_range(header, 1, end, width), header_row=None,
                                orientation="columns", note="transposed: fields in column A, compounds across"))
    for col in range(2, width + 1):
        compound = ws.cell(header, col).value
        for row in range(header + 1, end + 1):
            label, unit = split_unit(ws.cell(row, 1).value)
            kinase = label.split(" ")[0]
            ctx.add("selectivity", row, col, measure="ic50", unit=unit, compound=compound, kinase=kinase,
                    header_cells=[a1(header, col), a1(row, 1)])
    rs = ctx.ws("ratios")
    ctx.tables.append(TableInfo(sheet="ratios", range=a1_range(1, 1, rs.max_row, rs.max_column), header_row=1))
    for row in range(2, rs.max_row + 1):
        for col in range(2, rs.max_column + 1):
            off_target = str(rs.cell(1, col).value).split(" / ")[0]
            ctx.add("ratios", row, col, measure="selectivity_ratio", unit="fold", compound=rs.cell(row, 1).value,
                    kinase=off_target, header_cells=[a1(1, col), a1(row, 1)])


LAYOUTS: list[tuple[str, str, str, Callable[[Ctx, bool], None]]] = [
    # (filename pattern, layout name, assay, parser)
    (r"^PR-\d{4}-\d+_plate_export\.xlsx$", "plate-reader grid", "plate", parse_plate),
    (r"^DR-.*_IC50_summary\.xlsx$", "dose-response summary", "potency", parse_dose_response),
    (r"^STB-.*_stability\.xlsx$", "stability matrix", "stability", parse_stability),
    (r"^CoA_.*\.xlsx$", "certificate of analysis", "quality", parse_coa),
    (r"^SOL-.*_solubility\.xlsx$", "solubility, sheet per buffer", "solubility", parse_solubility),
    (r"^ELN_index_.*\.xlsx$", "notebook index", "notebook", parse_notebook),
    (r"^misc_assay_dump.*\.xlsx$", "assorted dump", "selectivity", parse_dump),
]


def parse_workbook(path: Path, include_hidden: bool = False) -> WorkbookReport:
    for pattern, layout, assay, parser in LAYOUTS:
        if re.match(pattern, path.name):
            ctx = Ctx(path, assay, layout)
            parser(ctx, include_hidden)
            return ctx.report()
    raise UnknownLayout(f"{path.name}: no parser for this layout. Write one; do not guess.")


def parse_all(folder: Path, include_hidden: bool = False) -> list[WorkbookReport]:
    return [parse_workbook(p, include_hidden) for p in sorted(folder.glob("*.xlsx"))]
