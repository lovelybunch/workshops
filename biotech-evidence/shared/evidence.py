"""From observations to evidence candidates, deterministically.

Code decides which cells support which proposition, and in which direction.
The model (exercise 02) only words the claim. Everything an evidence page
asserts is traceable to the `facts` listed here.
"""

from __future__ import annotations

import hashlib
import json
from collections import defaultdict

from openpyxl.utils import range_boundaries

from .excel import a1_range, slug
from .model import Fact, Observation, WorkbookReport, format_number

TEMPLATE_VERSION = "evidence-v1"

PROPOSITIONS = {
    "stability": "CRL-0420 drug substance is stable under ICH storage conditions",
    "potency": "{compound} inhibits TDK1 with IC50 below 100 nM",
    "quality": "Lot MAS-2611 meets its release specification",
    "solubility": "CRL-0420 solubility meets the 10000 ng/mL target",
    "selectivity": "{compound} is at least 30-fold selective for TDK1 over the kinase panel",
}
MEASURE_LABELS = {"assay_pct_lc": "assay", "total_impurities": "total impurities", "water": "water"}


class Candidate:
    def __init__(self, *, assay: str, compound: str, slug_: str, title: str, direction: str,
                 strength: str, report: WorkbookReport, sheet: str, facts: list[Fact],
                 condition: str | None = None) -> None:
        self.assay = assay
        self.compound = compound
        self.path = f"evidence/{compound}/{assay}/{slug_}"
        self.title = title
        self.proposition = PROPOSITIONS[assay].format(compound=compound)
        self.direction = direction
        self.strength = strength
        self.file = report.file
        self.sha256 = report.sha256
        self.sheet = sheet
        self.facts = facts
        self.condition = condition
        self.run_path = f"runs/{slug(report.file.removesuffix('.xlsx')).replace('_', '-')}"
        self.qc_flags: list[dict] = []
        self.claim: str | None = None

    @property
    def range(self) -> str:
        """Bounding A1 range of the facts on the main sheet."""
        cells = [f.ref.split("!", 1)[1] for f in self.facts
                 if f.ref.split("!", 1)[0] == self.sheet and not f.context]
        bounds = [range_boundaries(c) for c in cells]
        return a1_range(min(b[1] for b in bounds), min(b[0] for b in bounds),
                        max(b[3] for b in bounds), max(b[2] for b in bounds))

    @property
    def citation(self) -> str:
        sheet = f"'{self.sheet}'" if " " in self.sheet else self.sheet
        return f"{self.file}!{sheet}!{self.range}"

    @property
    def qc_status(self) -> str:
        return "hold" if any(f["severity"] == "hold" for f in self.qc_flags) else "pass"

    def fingerprint(self) -> str:
        """What the page asserts, minus the file hash. Same fingerprint: nothing to rewrite."""
        payload = {
            "v": TEMPLATE_VERSION, "facts": [f.model_dump() for f in self.facts],
            "direction": self.direction, "strength": self.strength, "proposition": self.proposition,
            "flags": sorted((f["rule"], f["cells"]) for f in self.qc_flags),
        }
        return hashlib.sha256(json.dumps(payload, sort_keys=True).encode()).hexdigest()[:16]


def fact(o: Observation, role: str, label: str) -> Fact:
    return Fact(ref=o.ref, role=role, label=label, value=o.value, text=o.text, unit=o.unit, formula=o.formula)


def header_fact(report: WorkbookReport, sheet: str, cell: str, role: str, label: str, text: str) -> Fact:
    return Fact(ref=f"{sheet}!{cell}", role=role, label=label, text=text, context=True)


def within(value: float | None, low: float | None, high: float | None) -> bool:
    if value is None:
        return True
    return (low is None or value >= low) and (high is None or value <= high)


# --- per assay ----------------------------------------------------------------

def stability(report: WorkbookReport, cells: dict[str, str]) -> list[Candidate]:
    groups: dict[tuple[str, str], list[Observation]] = defaultdict(list)
    for o in report.observations:
        if o.measure in MEASURE_LABELS:
            groups[(o.context["condition"], o.measure)].append(o)
    out = []
    for (condition, measure), obs in groups.items():
        obs.sort(key=lambda o: o.context["months"])
        label = MEASURE_LABELS[measure]
        first = obs[0]
        facts = [header_fact(report, o.sheet, o.header_cells[0], "condition", "condition header",
                             cells[f"{o.sheet}!{o.header_cells[0]}"]) for o in obs[:1]]
        for o in obs:
            facts.append(header_fact(report, o.sheet, o.header_cells[2], f"tp_{o.context['months']}m",
                                     "timepoint", str(o.context["timepoint"])))
            facts.append(fact(o, f"value_{o.context['months']}m", f"{label} at {o.context['timepoint']}"))
        facts.append(Fact(ref=f"{first.sheet}!{first.context['spec_cell']}", role="spec",
                          label=f"{label} specification", text=cells[f"{first.sheet}!{first.context['spec_cell']}"],
                          context=True))
        if any(o.kind == "censored" for o in obs):
            loq = next(o for o in report.observations if o.measure == "loq_total_impurities")
            facts.append(Fact(ref=loq.ref, role="loq", label="limit of quantitation", text=loq.text, context=True))
        ok = all(within(o.value, o.context["spec_low"], o.context["spec_high"]) for o in obs)
        direction = "supports" if ok else "contradicts"
        strength = "strong" if len(obs) >= 4 else "moderate"
        cond_slug = condition.lower().replace("%", "").replace("/", "-")
        out.append(Candidate(
            assay="stability", compound="CRL-0420", slug_=f"{cond_slug}-{label.replace(' ', '-')}",
            title=f"CRL-0420 stability: {label} at {condition}", direction=direction, strength=strength,
            report=report, sheet=first.sheet, facts=facts, condition=condition))
    return out


def potency(report: WorkbookReport, cells: dict[str, str]) -> list[Candidate]:
    rows: dict[str, list[Observation]] = defaultdict(list)
    for o in report.observations:
        if o.sheet == "Summary":
            rows[o.compound].append(o)
    out = []
    for compound, obs in rows.items():
        by = {(o.measure, o.context.get("replicate")): o for o in obs}
        facts = [fact(by[("ic50", r)], f"rep{r}", f"IC50 replicate {r}") for r in (1, 2, 3)]
        mean, sd, n = by[("ic50_mean", None)], by[("ic50_sd", None)], by[("n", None)]
        facts += [fact(mean, "mean", "mean IC50"), fact(sd, "sd", "SD of IC50"), fact(n, "n", "replicates")]
        direction = "supports" if mean.value is not None and mean.value < 100 else "contradicts"
        cv = (sd.value or 0) / mean.value if mean.value else 1
        strength = "strong" if cv < 0.2 and (n.value or 0) >= 3 else "moderate"
        out.append(Candidate(
            assay="potency", compound=compound, slug_="tdk1-ic50", title=f"{compound} TDK1 potency (IC50)",
            direction=direction, strength=strength, report=report, sheet="Summary", facts=facts))
    return out


def quality(report: WorkbookReport, cells: dict[str, str]) -> list[Candidate]:
    out = []
    for o in report.observations:
        if o.kind != "number" or "spec_cell" not in o.context:
            continue
        test = str(o.context["test"])
        facts = [
            header_fact(report, o.sheet, o.header_cells[1], "test", "test", test),
            fact(o, "result", f"{test} result"),
            Fact(ref=f"{o.sheet}!{o.context['spec_cell']}", role="spec", label=f"{test} specification",
                 text=str(o.context["spec_text"]), context=True),
        ]
        lot = next(x for x in report.observations if x.measure == "lot_number")
        facts.append(fact(lot, "lot", "lot number").model_copy(update={"context": True}))
        ok = within(o.value, o.context.get("spec_low"), o.context.get("spec_high"))
        out.append(Candidate(
            assay="quality", compound=o.compound or "CRL-0420", slug_=f"mas-2611-{slug(test).replace('_', '-')}",
            title=f"Lot MAS-2611: {test}", direction="supports" if ok else "contradicts", strength="strong",
            report=report, sheet=o.sheet, facts=facts))
    return out


def solubility(report: WorkbookReport, cells: dict[str, str]) -> list[Candidate]:
    out = []
    summary = [o for o in report.observations if o.sheet == "Summary"]
    for o in summary:
        if o.measure != "max_solubility":
            continue
        buffer = str(o.context["buffer"])
        row = o.cell[1:]
        target = next(x for x in summary if x.measure == "target" and x.cell == f"C{row}")
        meets = next(x for x in summary if x.measure == "meets_target" and x.cell == f"D{row}")
        reps = [x for x in report.observations if x.sheet == buffer and x.measure == "solubility"]
        facts = [header_fact(report, o.sheet, f"A{row}", "buffer", "buffer", buffer),
                 fact(o, "max", "max solubility"),
                 fact(target, "target", "target").model_copy(update={"context": True}),
                 fact(meets, "meets", "meets target")]
        facts += [fact(x, f"rep{x.context.get('sample_id')}", f"replicate {x.context.get('sample_id')}") for x in reps]
        ok = o.value is not None and target.value is not None and o.value >= target.value
        out.append(Candidate(
            assay="solubility", compound="CRL-0420", slug_=slug(buffer.split(" pH")[0]).replace("_", "-"),
            title=f"CRL-0420 solubility in {buffer}", direction="supports" if ok else "contradicts",
            strength="moderate", report=report, sheet="Summary", facts=facts))
    return out


def selectivity(report: WorkbookReport, cells: dict[str, str]) -> list[Candidate]:
    out = []
    compounds = sorted({o.compound for o in report.observations if o.sheet == "selectivity"})
    for compound in compounds:
        ic50 = [o for o in report.observations if o.sheet == "selectivity" and o.compound == compound]
        ratios = [o for o in report.observations if o.sheet == "ratios" and o.compound == compound]
        facts = [fact(o, f"ic50_{o.context['kinase']}", f"{o.context['kinase']} IC50") for o in ic50]
        facts += [fact(o, f"ratio_{o.context['kinase']}", f"{o.context['kinase']} / TDK1") for o in ratios]
        numeric = [o.value for o in ratios if o.kind == "number"]
        if len(numeric) < len(ratios) and not numeric:
            direction = "inconclusive"
        elif any(v < 30 for v in numeric):
            direction = "contradicts"
        elif len(numeric) < len(ratios):
            direction = "inconclusive"
        else:
            direction = "supports"
        out.append(Candidate(
            assay="selectivity", compound=compound, slug_="kinase-panel", title=f"{compound} kinase selectivity",
            direction=direction, strength="weak", report=report, sheet="selectivity", facts=facts))
    return out


BUILDERS = {"stability": stability, "potency": potency, "quality": quality,
            "solubility": solubility, "selectivity": selectivity}


def build(reports: list[WorkbookReport], workbooks_dir=None) -> list[Candidate]:
    out: list[Candidate] = []
    for report in reports:
        builder = BUILDERS.get(report.assay)
        if builder:
            out += builder(report, raw_cells_from(report, workbooks_dir))
    return out


def raw_cells_from(report: WorkbookReport, folder) -> dict[str, str]:
    from openpyxl import load_workbook

    from .env import WORKBOOKS

    wb = load_workbook((folder or WORKBOOKS) / report.file, data_only=True)
    return {f"{ws.title}!{c.coordinate}": str(c.value)
            for ws in wb.worksheets for row in ws.iter_rows() for c in row if c.value is not None}


__all__ = ["Candidate", "build", "format_number", "TEMPLATE_VERSION"]
