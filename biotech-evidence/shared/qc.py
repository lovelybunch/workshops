"""Deterministic QC rules over observations.

Each rule returns flags: {rule, severity, cells, message}. `cells` are
"Sheet!A1" or "Sheet!A1:B2" strings, so a flag can be matched against the exact
cells an evidence record cites. Severity "hold" keeps evidence out of the
"pass" pile until a person looks; "note" is shown but does not block.

No model is involved. A rule you can read is a rule you can defend in an audit.
"""

from __future__ import annotations

import math
import statistics
from collections import Counter, defaultdict

from .excel import cells_in, formula_refs
from .model import Observation, WorkbookReport

Flag = dict


def flag(rule: str, severity: str, cells: list[str], message: str, file: str) -> Flag:
    return {"rule": rule, "severity": severity, "cells": sorted(cells), "message": message, "file": file}


def expand(refs: list[str]) -> set[str]:
    out: set[str] = set()
    for ref in refs:
        sheet, _, rng = ref.rpartition("!")
        out |= {f"{sheet}!{c}" for c in cells_in(rng)} if rng and sheet else set()
    return out


def error_values(r: WorkbookReport) -> list[Flag]:
    return [flag("error-value", "hold", [o.ref], f"{o.text} in a {o.measure} cell (formula {o.formula})", r.file)
            for o in r.observations if o.kind == "error"]


def missing_values(r: WorkbookReport) -> list[Flag]:
    return [flag("missing-value", "hold", [o.ref], f"expected a {o.measure} value for {o.compound}, cell is empty", r.file)
            for o in r.observations if o.kind == "empty"]


def censored_values(r: WorkbookReport) -> list[Flag]:
    return [flag("censored-value", "note", [o.ref], f"{o.text!r} kept as a censored value, not a number", r.file)
            for o in r.observations if o.kind == "censored"]


def non_numeric_in_numeric(r: WorkbookReport) -> list[Flag]:
    groups: dict[tuple[str, str], list[Observation]] = defaultdict(list)
    for o in r.observations:
        groups[(o.sheet, o.measure)].append(o)
    out = []
    for (_, measure), obs in groups.items():
        numbers = sum(o.kind == "number" for o in obs)
        for o in obs:
            if o.kind == "text" and numbers >= 0.8 * len(obs):
                out.append(flag("non-numeric", "note", [o.ref],
                                f"{o.text!r} in a numeric {measure} column, excluded from calculations", r.file))
    return out


def unit_mismatch(r: WorkbookReport) -> list[Flag]:
    """Same measure, same workbook, more than one unit: hold the minority."""
    groups: dict[str, list[Observation]] = defaultdict(list)
    for o in r.observations:
        if o.unit and o.kind in {"number", "censored"} and not o.formula:
            groups[o.measure].append(o)
    out = []
    for measure, obs in groups.items():
        units = Counter(o.unit for o in obs)
        if len(units) < 2:
            continue
        majority = units.most_common(1)[0][0]
        for unit in units:
            if unit == majority:
                continue
            cells = [o.ref for o in obs if o.unit == unit]
            out.append(flag("unit-mismatch", "hold", cells,
                            f"{measure} reported in {unit} on {len(cells)} cells, {majority} everywhere else", r.file))
    return out


AGGREGATES = ("=MAX(", "=MIN(", "=AVERAGE(", "=SUM(", "=MEDIAN(")


def formula_units(r: WorkbookReport) -> list[Flag]:
    """An aggregate (MAX, AVERAGE, ...) whose header promises one unit but reads cells in another.

    Only aggregates: they pass their inputs' unit through. A ratio such as
    =B5/B4 is unitless by design, so it is not checked here.
    """
    by_ref = {o.ref: o for o in r.observations}
    out = []
    for o in r.observations:
        if not (o.formula and o.unit and o.formula.upper().startswith(AGGREGATES)):
            continue
        read_units = {by_ref[c].unit for c in expand([f"{s}!{rng}" for s, rng in formula_refs(o.formula, o.sheet)])
                      if c in by_ref and by_ref[c].unit}
        if read_units and read_units != {o.unit}:
            out.append(flag("formula-unit-mismatch", "hold", [o.ref],
                            f"header says {o.unit}, {o.formula} reads {', '.join(sorted(read_units))}", r.file))
    return out


def duplicate_sample_ids(r: WorkbookReport) -> list[Flag]:
    rows: dict[str, set[str]] = defaultdict(set)
    for o in r.observations:
        if o.context.get("sample_id") and o.context.get("row_range"):
            rows[str(o.context["sample_id"])].add(f"{o.sheet}!{o.context['row_range']}")
    return [flag("duplicate-sample-id", "hold", sorted(refs), f"sample id {sid} appears on {len(refs)} rows", r.file)
            for sid, refs in rows.items() if len(refs) > 1]


def out_of_spec(r: WorkbookReport) -> list[Flag]:
    out = []
    for o in r.observations:
        low, high = o.context.get("spec_low"), o.context.get("spec_high")
        if o.kind != "number" or (low is None and high is None) or o.measure.endswith("_spec"):
            continue
        where = " ".join(str(o.context[k]) for k in ("condition", "timepoint", "test") if o.context.get(k))
        unit = f" {o.unit}" if o.unit else ""
        if low is not None and o.value < low:
            out.append(flag("out-of-spec", "hold", [o.ref], f"{o.measure} {o.value:g}{unit} below {low:g} ({where})", r.file))
        elif high is not None and o.value > high:
            out.append(flag("out-of-spec", "hold", [o.ref], f"{o.measure} {o.value:g}{unit} above {high:g} ({where})", r.file))
    return out


def replicate_outliers(r: WorkbookReport, fold: float = 3.0) -> list[Flag]:
    """A replicate more than `fold` away from the median of its group (log scale)."""
    groups: dict[str, list[Observation]] = defaultdict(list)
    for o in r.observations:
        if o.context.get("replicate") and o.kind == "number" and o.measure == "ic50":
            groups[str(o.compound)].append(o)
    out = []
    for compound, obs in groups.items():
        median = statistics.median(o.value for o in obs)
        for o in obs:
            if abs(math.log10(o.value / median)) > math.log10(fold):
                out.append(flag("replicate-outlier", "hold", [o.ref],
                                f"{compound} replicate {o.context['replicate']} = {o.value:g}, "
                                f"median {median:g}, more than {fold:g}x away", r.file))
    return out


def hidden_sheets(r: WorkbookReport) -> list[Flag]:
    return [flag("hidden-sheet", "note", [f"{s.name}!A1"], f"hidden sheet {s.name!r} present; {s.note}", r.file)
            for s in r.sheets if s.state != "visible"]


def ambiguous_dates(r: WorkbookReport) -> list[Flag]:
    return [flag("ambiguous-date", "note", [f"{o.sheet}!{o.context['date_cell']}"],
                 f"{o.context['entry']}: date is {o.context['date_quality']}", r.file)
            for o in r.observations if str(o.context.get("date_quality", "")).startswith(("ambiguous", "month"))]


def upstream(r: WorkbookReport, flags: list[Flag]) -> list[Flag]:
    """Formula cells that read a held cell are held too, until nothing changes."""
    held = expand([c for f in flags if f["severity"] == "hold" for c in f["cells"]])
    out: list[Flag] = []
    changed = True
    while changed:
        changed = False
        for o in r.observations:
            if not o.formula or o.ref in held:
                continue
            reads = expand([f"{s}!{rng}" for s, rng in formula_refs(o.formula, o.sheet)])
            if reads & held:
                out.append(flag("reads-held-cell", "hold", [o.ref],
                                f"{o.formula} reads {', '.join(sorted(reads & held))}", r.file))
                held.add(o.ref)
                changed = True
    return out


RULES = [error_values, missing_values, censored_values, non_numeric_in_numeric, unit_mismatch,
         formula_units, duplicate_sample_ids, out_of_spec, replicate_outliers, hidden_sheets, ambiguous_dates]


def run(reports: list[WorkbookReport]) -> list[Flag]:
    flags: list[Flag] = []
    for r in reports:
        mine = [f for rule in RULES for f in rule(r)]
        flags += mine + upstream(r, mine)
    return flags


def attach(candidates, flags: list[Flag]) -> None:
    """Give each evidence candidate the flags that touch any cell it cites."""
    for c in candidates:
        cited = {f.ref for f in c.facts}
        c.qc_flags = [f for f in flags if f["file"] == c.file and expand(f["cells"]) & cited]
