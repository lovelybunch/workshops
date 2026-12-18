"""Generate the Coralline Therapeutics workbooks (synthetic, deterministic).

    python data/generate.py            # rev A of everything into data/workbooks/
                                       # plus rev B of the stability study into data/revisions/

Every number here is invented. Coralline Therapeutics, CRL-0420, the TDK1 target,
Mangrove Analytical Services and every person named are fictional.

The files are deliberately messy, one layout each, and four problems are planted
for the QC gate in exercise 03 to find:

  unit mismatch        SOL-0420-03 solubility: the "Buffer C" sheet reports ug/mL,
                       the other buffers ng/mL, and the Summary MAX() mixes them.
  duplicate sample id  SOL-0420-03 solubility: SOL03-B-R2 appears twice on "Buffer B".
  out of spec          STB-0420-01 stability: 40C/75%RH 6 M assay 93.8 (spec 95.0-105.0).
  replicate outlier    DR-TDK1 IC50 summary: CRL-0431 rep 2 is 188.0 nM next to 22.4 and 24.1.

Plus the usual mess: a metadata block above a 96-well grid, merged header cells,
units inside headers and values, "<LOQ" text, a hidden sheet, formulas with cached
values, a transposed table, #DIV/0! and #VALUE! errors, and mixed date formats.

openpyxl writes formulas without cached values and stamps the save time into the
file. Real Excel files carry both the formula and its last computed value, so
`finalize()` injects the values we computed here, pins the timestamps and stores
the zip entries uncompressed: the same seed gives the same bytes, so the same sha256.
"""

from __future__ import annotations

import argparse
import datetime as dt
import io
import math
import random
import re
import shutil
import statistics
import zipfile
from pathlib import Path

from openpyxl import Workbook
from openpyxl.styles import Alignment, Font

HERE = Path(__file__).resolve().parent
OUT = HERE / "workbooks"
REV = HERE / "revisions"
SEED = 420
FIXED_TIME = "2026-12-01T09:00:00Z"
BOLD = Font(bold=True)


class Cached:
    """Collects the cached value for each formula cell, per sheet."""

    def __init__(self) -> None:
        self.values: dict[str, dict[str, object]] = {}

    def formula(self, ws, ref: str, formula: str, value: object, number_format: str | None = None) -> None:
        ws[ref] = formula
        if number_format:
            ws[ref].number_format = number_format
        self.values.setdefault(ws.title, {})[ref] = value


def finalize(wb: Workbook, cached: Cached, path: Path) -> None:
    """Save with cached formula values, fixed timestamps and stable zip bytes."""
    buf = io.BytesIO()
    wb.save(buf)
    sheet_files = {ws.title: f"xl/worksheets/sheet{i + 1}.xml" for i, ws in enumerate(wb.worksheets)}
    by_file = {sheet_files[title]: refs for title, refs in cached.values.items()}

    src = zipfile.ZipFile(io.BytesIO(buf.getvalue()))
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w", zipfile.ZIP_STORED) as dst:
        for name in src.namelist():
            data = src.read(name).decode("utf-8")
            if name == "docProps/core.xml":
                data = re.sub(r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ", FIXED_TIME, data)
                data = data.replace("<dc:creator>openpyxl</dc:creator>", "<dc:creator>Coralline LIMS export</dc:creator>")
            for ref, value in by_file.get(name, {}).items():
                data = _inject(data, ref, value)
            info = zipfile.ZipInfo(name, date_time=(2026, 12, 1, 9, 0, 0))
            dst.writestr(info, data.encode("utf-8"))
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(out.getvalue())


def _inject(xml: str, ref: str, value: object) -> str:
    pattern = re.compile(rf'<c r="{ref}"([^>]*)><f>(.*?)</f><v ?/></c>')
    match = pattern.search(xml)
    if not match:
        raise RuntimeError(f"formula cell {ref} not found")
    attrs = re.sub(r'\s*t="[^"]*"', "", match.group(1))
    if isinstance(value, str) and value.startswith("#"):
        cell = f'<c r="{ref}"{attrs} t="e"><f>{match.group(2)}</f><v>{value}</v></c>'
    elif isinstance(value, str):
        cell = f'<c r="{ref}"{attrs} t="str"><f>{match.group(2)}</f><v>{value}</v></c>'
    else:
        cell = f'<c r="{ref}"{attrs}><f>{match.group(2)}</f><v>{repr(float(value))}</v></c>'
    return xml[: match.start()] + cell + xml[match.end():]


# --- 1. Plate reader export: metadata block above a 96-well grid -------------

def plate_reader(rng: random.Random) -> None:
    wb, cached = Workbook(), Cached()
    ws = wb.active
    ws.title = "Results"
    meta = [
        ("TideScan 960 Microplate Reader: Export", None),
        ("Software version", "4.2.1"),
        ("Plate ID", "PR-2026-118"),
        ("Protocol", "TDK1 ADP-Glo 10pt"),
        ("Read date", "2026-09-14 10:42"),
        ("Read mode", "Luminescence"),
        ("Integration time", "0.5 s"),
        ("Operator", "N. Okafor"),
        ("Compound map", "see sheet 'Layout'"),
    ]
    for i, (k, v) in enumerate(meta, start=1):
        ws.cell(i, 1, k)
        if v is not None:
            ws.cell(i, 2, v)
    ws["A1"].font = BOLD
    ws["A11"] = "Raw data (RLU)"
    for col in range(1, 13):
        ws.cell(12, col + 1, col)
    layout = wb.create_sheet("Layout")
    for col in range(1, 13):
        layout.cell(1, col + 1, col)

    rows = "ABCDEFGH"
    compounds = {"A": ("CRL-0420", 8.0), "B": ("CRL-0420", 8.0), "C": ("CRL-0417", 15.4),
                 "D": ("CRL-0417", 15.4), "E": ("CRL-0431", 23.3), "F": ("CRL-0431", 23.3),
                 "G": ("CRL-0388", 41.4), "H": ("CRL-0388", 41.4)}
    concs = [round(3000 / 3**i, 4) for i in range(10)]
    hi, lo = 52000.0, 2100.0
    for r, letter in enumerate(rows):
        ws.cell(13 + r, 1, letter)
        layout.cell(2 + r, 1, letter)
        name, ic50 = compounds[letter]
        for col in range(1, 13):
            if col == 1:
                value, label = hi * rng.uniform(0.95, 1.05), "HI ctrl (DMSO)"
            elif col == 12:
                value, label = lo * rng.uniform(0.9, 1.1), "LO ctrl (no enzyme)"
            else:
                conc = concs[col - 2]
                frac = 1 / (1 + (conc / ic50) ** 1.0)
                value = (lo + (hi - lo) * frac) * rng.uniform(0.96, 1.04)
                label = f"{name} {conc:g} nM"
            ws.cell(13 + r, col + 1, round(value))
            layout.cell(2 + r, col + 1, label)
    ws["B17"] = "OVRFLW"  # well E1 saturated the detector
    ws["A22"] = "Temperature"
    ws["B22"] = "24.8 C"
    finalize(wb, cached, OUT / "PR-2026-118_plate_export.xlsx")


# --- 2. Dose-response summary: replicates plus formula columns ---------------

IC50 = {
    "CRL-0420": [8.1, 7.6, 8.4],
    "CRL-0388": [41.2, 38.9, 44.0],
    "CRL-0417": [15.3, 16.1, 14.8],
    "CRL-0431": [22.4, 188.0, 24.1],  # planted: replicate outlier
    "REF-7": [2.9, 3.1, 3.3],
}


def dose_response() -> None:
    wb, cached = Workbook(), Cached()
    ws = wb.active
    ws.title = "Summary"
    ws["A1"] = "TDK1 biochemical potency summary (ADP-Glo), Coralline Therapeutics"
    ws["A1"].font = BOLD
    ws["A2"] = "Plates: PR-2026-112, PR-2026-115, PR-2026-118"
    headers = ["Compound", "IC50 rep1 (nM)", "IC50 rep2 (nM)", "IC50 rep3 (nM)",
               "Mean IC50 (nM)", "SD (nM)", "Hill slope", "n"]
    for c, h in enumerate(headers, start=1):
        ws.cell(4, c, h).font = BOLD
    hills = {"CRL-0420": 1.02, "CRL-0388": 0.94, "CRL-0417": 1.08, "CRL-0431": 0.88, "REF-7": 1.11}
    for i, (cpd, reps) in enumerate(IC50.items()):
        row = 5 + i
        ws.cell(row, 1, cpd)
        for j, v in enumerate(reps):
            ws.cell(row, 2 + j, v)
        cached.formula(ws, f"E{row}", f"=AVERAGE(B{row}:D{row})", statistics.mean(reps), "0.0")
        cached.formula(ws, f"F{row}", f"=STDEV(B{row}:D{row})", statistics.stdev(reps), "0.0")
        ws.cell(row, 7, hills[cpd])
        cached.formula(ws, f"H{row}", f"=COUNT(B{row}:D{row})", len(reps))
    notes = wb.create_sheet("Notes")
    notes["A1"] = "CRL-0431 rep 2 ran on plate PR-2026-115 after an ATP lot change. Not yet repeated."
    notes["A2"] = "REF-7 is the in-house reference inhibitor."
    finalize(wb, cached, OUT / "DR-TDK1_IC50_summary.xlsx")


# --- 3. Stability study: merged headers, units in headers, <LOQ --------------

def stability(revision: str, path: Path) -> None:
    wb, cached = Workbook(), Cached()
    ws = wb.active
    ws.title = "Stability data"
    ws["A1"] = "CRL-0420 drug substance, lot MAS-2611: ICH stability study STB-0420-01"
    ws["A1"].font = BOLD
    ws["A2"] = "Protocol STB-P-007 v2 | Container: double LDPE bag in HDPE drum"
    ws.merge_cells("A4:A5")
    ws["A4"] = "Timepoint"
    ws.merge_cells("B4:D4")
    ws["B4"] = "25°C / 60% RH (long term)"
    ws.merge_cells("E4:G4")
    ws["E4"] = "40°C / 75% RH (accelerated)"
    for start in (2, 5):
        ws.cell(5, start, "Assay (% LC)")
        ws.cell(5, start + 1, "Total impurities (% area)")
        ws.cell(5, start + 2, "Water (% w/w)")
    for ref in ("A4", "B4", "E4"):
        ws[ref].alignment = Alignment(horizontal="center")
        ws[ref].font = BOLD
    impurity_6m = 0.46 if revision == "B" else 0.42
    data = [
        ("T0", 100.2, "<LOQ", 0.21, 100.2, "<LOQ", 0.21),
        ("1 M", 100.0, 0.08, 0.22, 99.1, 0.19, 0.30),
        ("3 M", 99.6, 0.15, 0.24, 97.0, 0.48, 0.41),
        ("6 M", 99.1, impurity_6m, 0.25, 93.8, 1.31, 0.55),  # planted: 40C assay out of spec
    ]
    for r, row in enumerate(data, start=6):
        for c, v in enumerate(row, start=1):
            ws.cell(r, c, v)
    ws["A11"] = "Specification"
    for start in (2, 5):
        ws.cell(11, start, "95.0 - 105.0")
        ws.cell(11, start + 1, "NMT 1.0")
        ws.cell(11, start + 2, "NMT 0.5")
    ws["A12"] = "LOQ for total impurities = 0.05 % area"
    if revision == "B":
        ws["A13"] = "Rev B 2026-11-02: 6 M impurity at 25°C re-integrated (analyst J. Tiare)."
    finalize(wb, cached, path)


# --- 4. CRO certificate of analysis: key-value layout ------------------------

def coa() -> None:
    wb, cached = Workbook(), Cached()
    ws = wb.active
    ws.title = "CoA"
    ws.merge_cells("A1:D1")
    ws["A1"] = "MANGROVE ANALYTICAL SERVICES"
    ws["A1"].font = BOLD
    ws.merge_cells("A2:D2")
    ws["A2"] = "Certificate of Analysis"
    kv = [
        ("Product:", "CRL-0420 (free base)"),
        ("Client:", "Coralline Therapeutics"),
        ("Lot number:", "MAS-2611"),
        ("Manufacture date:", dt.datetime(2026, 6, 3)),
        ("Retest date:", "2027-06"),
        ("Batch size:", "1.84 kg"),
    ]
    for i, (k, v) in enumerate(kv, start=4):
        ws.cell(i, 1, k)
        ws.cell(i, 2, v)
    ws["B7"].number_format = "yyyy-mm-dd"
    for c, h in enumerate(["Test", "Method", "Specification", "Result"], start=1):
        ws.cell(11, c, h).font = BOLD
    tests = [
        ("Appearance", "Visual", "White to off-white powder", "Conforms"),
        ("Identity (HPLC RT)", "MAS-HPLC-14", "Conforms to reference", "Conforms"),
        ("Assay (HPLC, anhydrous)", "MAS-HPLC-14", "98.0 - 102.0 %", "99.6 %"),
        ("Purity (HPLC)", "MAS-HPLC-14", "NLT 98.5 % area", "99.3 % area"),
        ("Largest unspecified impurity", "MAS-HPLC-14", "NMT 0.10 %", "0.07 %"),
        ("Water (KF)", "USP <921>", "NMT 0.5 % w/w", "0.21 % w/w"),
        ("Residual solvents (EtOAc)", "GC-HS", "NMT 5000 ppm", "420 ppm"),
    ]
    for r, row in enumerate(tests, start=12):
        for c, v in enumerate(row, start=1):
            ws.cell(r, c, v)
    ws["A20"] = "Conclusion:"
    ws["B20"] = "The lot complies with the specification."
    ws["A22"] = "Approved by:"
    ws["B22"] = "L. Kekoa, QA Manager"
    finalize(wb, cached, OUT / "CoA_MAS-2611_CRL-0420.xlsx")


# --- 5. Solubility screen: a sheet per buffer, hidden draft, formula column --

def solubility(rng: random.Random) -> None:
    wb, cached = Workbook(), Cached()
    info = wb.active
    info.title = "Study info"
    for i, (k, v) in enumerate([
        ("Study", "SOL-0420-03 kinetic solubility, CRL-0420 lot MAS-2611"),
        ("Method", "Shake-flask 24 h, 25°C, HPLC-UV quantitation"),
        ("Replicates", "3 per buffer"),
        ("Analyst", "P. Moana"),
    ], start=1):
        info.cell(i, 1, k)
        info.cell(i, 2, v)

    # (sheet title, unit, true solubility in ng/mL)
    buffers = [("Buffer A pH 1.2", "ng/mL", 182000.0), ("Buffer B pH 6.8", "ng/mL", 38500.0),
               ("Buffer C pH 7.4", "ug/mL", 21700.0)]  # planted: ug/mL on one sheet
    ranges: dict[str, tuple[str, float]] = {}
    for letter, (title, unit, truth) in zip("ABC", buffers):
        ws = wb.create_sheet(title)
        ws["A1"] = f"{title}: measured concentration in filtrate"
        headers = ["Sample ID", "Replicate", f"Measured ({unit})", "Dilution factor", f"Solubility ({unit})"]
        for c, h in enumerate(headers, start=1):
            ws.cell(3, c, h).font = BOLD
        finals = []
        for i in range(3):
            row = 4 + i
            sample_id = f"SOL03-{letter}-R{i + 1}"
            if letter == "B" and i == 2:
                sample_id = "SOL03-B-R2"  # planted: duplicate sample id (label printed twice)
            final = truth * rng.uniform(0.95, 1.05)
            if unit == "ug/mL":
                final /= 1000
            dilution = 100 if final > 10000 else (10 if final > 1000 else 1)
            measured = round(final / dilution, 3 if unit == "ug/mL" else 1)
            ws.cell(row, 1, sample_id)
            ws.cell(row, 2, i + 1)
            ws.cell(row, 3, measured)
            ws.cell(row, 4, dilution)
            cached.formula(ws, f"E{row}", f"=C{row}*D{row}", measured * dilution)
            finals.append(measured * dilution)
        ranges[title] = (f"'{title}'!E4:E6", max(finals))

    hidden = wb.create_sheet("Buffer B draft (old)")
    hidden.sheet_state = "hidden"
    hidden["A1"] = "Superseded: first pull, filter adsorption suspected. Do not use."
    hidden["A3"], hidden["B3"] = "Sample ID", "Measured (ng/mL)"
    for i in range(3):
        hidden.cell(4 + i, 1, f"SOL03-B-R{i + 1}")
        hidden.cell(4 + i, 2, round(12000 * rng.uniform(0.9, 1.1), 1))

    summary = wb.create_sheet("Summary")
    for c, h in enumerate(["Buffer", "Max solubility (ng/mL)", "Target (ng/mL)", "Meets target"], start=1):
        summary.cell(1, c, h).font = BOLD
    for i, (title, _, _) in enumerate(buffers):
        row = 2 + i
        ref, maximum = ranges[title]
        summary.cell(row, 1, title)
        cached.formula(summary, f"B{row}", f"=MAX({ref})", maximum)
        summary.cell(row, 3, 10000)
        cached.formula(summary, f"D{row}", f'=IF(B{row}>=C{row},"yes","no")', "yes" if maximum >= 10000 else "no")
    finalize(wb, cached, OUT / "SOL-0420-03_solubility.xlsx")


# --- 6. Lab notebook index: free text, mixed date formats --------------------

def notebook() -> None:
    wb, cached = Workbook(), Cached()
    ws = wb.active
    ws.title = "Index"
    headers = ["Entry", "Date", "Scientist", "Project", "Title", "Linked file", "Comments"]
    for c, h in enumerate(headers, start=1):
        ws.cell(1, c, h).font = BOLD
    rows = [
        ("ELN-0420-031", dt.datetime(2026, 6, 20), "L. Kekoa", "CRL-0420", "Lot MAS-2611 received", "CoA_MAS-2611_CRL-0420.xlsx", "CoA checked against PO. Lot released to discovery."),
        ("ELN-0420-034", "01/07/2026", "J. Tiare", "CRL-0420", "Stability T0 set down", "STB-0420-01_stability.xlsx", "T0 impurities below LOQ (0.05 % area)."),
        ("ELN-0420-041", dt.datetime(2026, 9, 14), "N. Okafor", "TDK1", "Plate 118 potency run", "PR-2026-118_plate_export.xlsx", "Edge well E1 overflowed the detector, could not re-read. Exclude from controls."),
        ("ELN-0420-042", "Sept 2026", "N. Okafor", "TDK1", "IC50 summary update", "DR-TDK1_IC50_summary.xlsx", "CRL-0431 rep 2 looks off, ATP lot changed on plate 115. Repeat requested."),
        ("ELN-0420-047", dt.datetime(2026, 10, 2), "P. Moana", "CRL-0420", "Solubility screen", "SOL-0420-03_solubility.xlsx", "Buffer C results came back from the instrument PC in ug/mL, not ng/mL. Buffer B R3 tube printed with the R2 label."),
        ("ELN-0420-052", "2026-12-01", "J. Tiare", "CRL-0420", "Stability 6 M pull", "STB-0420-01_stability.xlsx", "40C 6 M assay low, OOS investigation OOS-26-014 opened."),
        ("ELN-0420-055", dt.datetime(2026, 11, 20), "N. Okafor", "TDK1", "Selectivity panel", "misc_assay_dump_FINAL_v3.xlsx", "CRL-0431 TDK1 value still missing in the dump, ratios sheet broken."),
    ]
    for r, row in enumerate(rows, start=2):
        for c, v in enumerate(row, start=1):
            ws.cell(r, c, v)
            if isinstance(v, dt.datetime):
                ws.cell(r, c).number_format = "yyyy-mm-dd"
    finalize(wb, cached, OUT / "ELN_index_2026H2.xlsx")


# --- 7. The broken one: empty sheet, transposed table, error values ----------

def broken() -> None:
    wb, cached = Workbook(), Cached()
    wb.active.title = "Sheet1"  # left empty, as found
    ws = wb.create_sheet("selectivity")
    ws["A1"] = "Kinase panel IC50 (nM), transposed by whoever pasted it"
    table = [
        ("Compound", "CRL-0420", "CRL-0417", "CRL-0431"),
        ("TDK1 IC50 (nM)", 8.0, 15.4, None),  # CRL-0431 TDK1 never filled in
        ("TDK2 IC50 (nM)", 640, 95, 410),
        ("REEFK IC50 (nM)", ">10000", 3200, 2900),
        ("SHOAL1 IC50 (nM)", 2150, 870, "n.d."),
    ]
    for r, row in enumerate(table, start=3):
        for c, v in enumerate(row, start=1):
            if v is not None:
                ws.cell(r, c, v)
    ratios = wb.create_sheet("ratios")
    for c, h in enumerate(["Compound", "TDK2 / TDK1", "REEFK / TDK1", "SHOAL1 / TDK1"], start=1):
        ratios.cell(1, c, h).font = BOLD
    cols = {"CRL-0420": "B", "CRL-0417": "C", "CRL-0431": "D"}
    for i, (cpd, col) in enumerate(cols.items()):
        row = 2 + i
        ratios.cell(row, 1, cpd)
        values = {k: ws[f"{col}{r}"].value for k, r in (("tdk1", 4), ("tdk2", 5), ("reefk", 6), ("shoal1", 7))}
        for j, (key, src_row) in enumerate((("tdk2", 5), ("reefk", 6), ("shoal1", 7))):
            num, den = values[key], values["tdk1"]
            if not isinstance(num, (int, float)):
                result: object = "#VALUE!"
            elif not den:
                result = "#DIV/0!"
            else:
                result = num / den
            ref = f"{'BCD'[j]}{row}"
            cached.formula(ratios, ref, f"=selectivity!{col}{src_row}/selectivity!{col}4", result, "0.0")
    finalize(wb, cached, OUT / "misc_assay_dump_FINAL_v3.xlsx")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--seed", type=int, default=SEED)
    parser.add_argument("--out", type=Path, help="write somewhere else (the selftest uses this)")
    args = parser.parse_args()
    global OUT, REV
    if args.out:
        OUT, REV = args.out / "workbooks", args.out / "revisions"
    if OUT.exists():
        shutil.rmtree(OUT)
    rng = random.Random(args.seed)
    plate_reader(rng)
    dose_response()
    stability("A", OUT / "STB-0420-01_stability.xlsx")
    stability("B", REV / "STB-0420-01_stability.xlsx")
    coa()
    solubility(rng)
    notebook()
    broken()
    for path in sorted(OUT.glob("*.xlsx")) + sorted(REV.glob("*.xlsx")):
        print(f"wrote {path}")


if __name__ == "__main__":
    main()
