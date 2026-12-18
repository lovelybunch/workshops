"""Render evidence, assay-run and compound pages, and land them idempotently.

Idempotency without a page delete: every page carries a `fingerprint` metadata
key, a hash of what it asserts. One `coco query --filter fingerprint:exists`
returns every page we own with its metadata, so a re-run knows what is already
there before it writes anything:

  same fingerprint, same file sha256   -> skip (no new version, no model call)
  same fingerprint, new file sha256    -> `coco meta patch sha256=...` (no new version)
  new fingerprint                      -> write the claim, check it, `coco page put` (new version)
"""

from __future__ import annotations

import hashlib
import json
import posixpath
from collections import defaultdict
from dataclasses import dataclass, field
from pathlib import Path

from . import coco
from .claims import check
from .evidence import Candidate
from .model import WorkbookReport, format_number

EVIDENCE_TEMPLATE = {
    "path": "templates/evidence",
    "title": "Evidence",
    "frontmatter": {
        "description": "One claim, backed by exact cells in one workbook. Written by the evidence pipeline.",
        "defaultPathPrefix": "evidence",
        "metadataSchema": {"fields": [
            {"key": "claim", "type": "text", "required": True},
            {"key": "proposition", "type": "string", "required": True},
            {"key": "direction", "type": "select", "options": ["supports", "contradicts", "inconclusive"], "required": True},
            {"key": "strength", "type": "select", "options": ["strong", "moderate", "weak"], "required": True},
            {"key": "assay", "type": "select", "options": ["potency", "stability", "quality", "solubility", "selectivity"], "required": True},
            {"key": "compound", "type": "string", "required": True},
            {"key": "condition", "type": "string"},
            {"key": "source-file", "type": "string", "required": True},
            {"key": "sheet", "type": "string", "required": True},
            {"key": "range", "type": "string", "required": True},
            {"key": "citation", "type": "string", "required": True},
            {"key": "sha256", "type": "string", "required": True},
            {"key": "qc-status", "type": "select", "options": ["pass", "hold", "released", "rejected"], "required": True},
            {"key": "qc-flags", "type": "list"},
            {"key": "reviewed-by", "type": "string"},
            {"key": "review-note", "type": "text"},
            {"key": "claim-writer", "type": "string"},
            {"key": "assay-run", "type": "string"},
            {"key": "fingerprint", "type": "string"},
        ]},
    },
    "content": "# {Claim title}\n\n> {claim}\n\n## Cells\n\n## QC flags\n\n## Provenance\n",
}

ASSAY_RUN_TEMPLATE = {
    "path": "templates/assay-run",
    "title": "Assay run",
    "frontmatter": {
        "description": "One source workbook as the pipeline read it: sheets, tables, flags and the evidence it backs.",
        "defaultPathPrefix": "runs",
        "metadataSchema": {"fields": [
            {"key": "assay", "type": "select", "required": True,
             "options": ["plate", "potency", "stability", "quality", "solubility", "selectivity", "notebook"]},
            {"key": "source-file", "type": "string", "required": True},
            {"key": "sha256", "type": "string", "required": True},
            {"key": "layout", "type": "string"},
            {"key": "sheets", "type": "list"},
            {"key": "hidden-sheets", "type": "list"},
            {"key": "observations", "type": "number"},
            {"key": "qc-status", "type": "select", "options": ["pass", "hold"], "required": True},
            {"key": "qc-flags", "type": "list"},
            {"key": "fingerprint", "type": "string"},
        ]},
    },
    "content": "# {Source file}\n\n## Sheets\n\n## Tables\n\n## QC flags\n\n## Evidence\n",
}


def rel(from_path: str, to_path: str) -> str:
    return posixpath.relpath(to_path, posixpath.dirname(from_path))


def digest(*parts: object) -> str:
    return hashlib.sha256(json.dumps(parts, sort_keys=True, default=str).encode()).hexdigest()[:16]


def md_cell(text: object) -> str:
    return str(text).replace("|", "\\|").replace("\n", " ")


def qc_rules(flags: list[dict]) -> list[str]:
    return sorted({f["rule"] for f in flags})


def search_terms(c: Candidate) -> str:
    terms = [c.compound, c.assay, c.direction]
    if c.condition:
        temperature, humidity = c.condition.split("/")
        terms += [temperature, humidity.replace("%", "")]
    months = sorted({int(f.role[3:-1]) for f in c.facts if f.role.startswith("tp_")})
    terms += [f"{m} month{'s' if m > 1 else ''}" for m in months if m]
    return ", ".join(terms)


# --- evidence -----------------------------------------------------------------

def evidence_metadata(c: Candidate, claim: str, writer_name: str) -> dict:
    meta = {
        "claim": claim, "proposition": c.proposition, "direction": c.direction, "strength": c.strength,
        "assay": c.assay, "compound": c.compound, "source-file": c.file, "sheet": c.sheet,
        "range": c.range, "citation": c.citation, "sha256": c.sha256, "qc-status": c.qc_status,
        "qc-flags": qc_rules(c.qc_flags), "claim-writer": writer_name, "assay-run": c.run_path,
        "fingerprint": c.fingerprint(),
    }
    if c.condition:
        meta["condition"] = c.condition
    return meta


def evidence_body(c: Candidate, claim: str, writer_name: str) -> str:
    compound = f"entities/compound/{c.compound}"
    lines = [
        f"# {c.title}", "", f"> {claim}", "",
        "| | |", "| --- | --- |",
        f"| Proposition | {c.proposition} |",
        f"| Direction | **{c.direction}** ({c.strength}) |",
        f"| QC | {c.qc_status} (see the `qc-status` metadata for the current review state) |",
        f"| Cites | `{c.citation}` |",
        f"| Compound | [{c.compound}]({rel(c.path, compound)}) |",
        f"| Source run | [{c.file}]({rel(c.path, c.run_path)}) |",
        f"| Search terms | {search_terms(c)} |",
        "", "## Cells", "",
        "| Cell | What | Shows | Unit | Formula |", "| --- | --- | --- | --- | --- |",
    ]
    for f in c.facts:
        what = f.label + (" (context)" if f.context else "")
        lines.append(f"| `{md_cell(f.ref)}` | {md_cell(what)} | {md_cell(f.display())} | {f.unit or ''} | "
                     f"{('`' + md_cell(f.formula) + '`') if f.formula else ''} |")
    lines += ["", "## QC flags", ""]
    if c.qc_flags:
        for f in c.qc_flags:
            cells = ", ".join(f"`{x}`" for x in f["cells"])
            lines.append(f"- **{f['rule']}** ({f['severity']}) {cells}: {f['message']}")
    else:
        lines.append("None.")
    lines += [
        "", "## Provenance", "",
        f"- Claim worded by `{writer_name}` from the cells above; every number in it was checked against them before landing.",
        f"- Direction and strength come from deterministic rules, not from the model.",
        f"- The file's sha256 is in the `sha256` metadata. If the file changes but these cells do not, only that key moves.",
        "",
    ]
    return "\n".join(lines)


# --- assay runs ---------------------------------------------------------------

def run_path(report: WorkbookReport) -> str:
    from .excel import slug
    return f"runs/{slug(report.file.removesuffix('.xlsx')).replace('_', '-')}"


def plate_zprime(report: WorkbookReport) -> tuple[float, int, int] | None:
    import statistics
    hi = [o.value for o in report.observations if o.context.get("role") == "hi_ctrl" and o.kind == "number"]
    lo = [o.value for o in report.observations if o.context.get("role") == "lo_ctrl" and o.kind == "number"]
    if len(hi) < 3 or len(lo) < 3:
        return None
    z = 1 - 3 * (statistics.stdev(hi) + statistics.stdev(lo)) / abs(statistics.mean(hi) - statistics.mean(lo))
    return z, len(hi), len(lo)


def run_page(report: WorkbookReport, flags: list[dict], evidence: list[dict]) -> tuple[str, str, dict]:
    path = run_path(report)
    mine = [f for f in flags if f["file"] == report.file]
    status = "hold" if any(f["severity"] == "hold" for f in mine) else "pass"
    lines = [
        f"# {report.file}", "",
        f"Layout: **{report.layout}**. Assay: **{report.assay}**. {len(report.observations)} observations read.", "",
        f"File sha256: `{report.sha256}`", "",
        "## Sheets", "", "| Sheet | State | Used range | Parsed | Note |", "| --- | --- | --- | --- | --- |",
    ]
    for s in report.sheets:
        lines.append(f"| {md_cell(s.name)} | {s.state} | {s.dimensions} | {'yes' if s.parsed else 'no'} | {md_cell(s.note)} |")
    lines += ["", "## Tables", "", "| Sheet | Range | Header row | Orientation | Note |", "| --- | --- | --- | --- | --- |"]
    for t in report.tables:
        lines.append(f"| {md_cell(t.sheet)} | `{t.range}` | {t.header_row or ''} | {t.orientation} | {md_cell(t.note)} |")
    if report.assay == "plate" and (z := plate_zprime(report)):
        lines += ["", "## Plate quality", "",
                  f"Z' = {z[0]:.2f} from {z[1]} HI and {z[2]} LO control wells (non-numeric wells excluded)."]
    if report.assay == "notebook":
        lines += ["", "## Entries", "", "| Entry | Date | Scientist | File | Comment |", "| --- | --- | --- | --- | --- |"]
        for o in report.observations:
            ctx = o.context
            lines.append(f"| {ctx['entry']} | {ctx.get('date') or md_cell(ctx['date_quality'])} | {ctx['scientist']} | "
                         f"{ctx['linked_file']} | {md_cell(o.text)} |")
    lines += ["", "## QC flags", ""]
    lines += [f"- **{f['rule']}** ({f['severity']}) {', '.join(f'`{c}`' for c in f['cells'])}: {f['message']}"
              for f in mine] or ["None."]
    lines += ["", "## Evidence", ""]
    lines += [f"- [{e['title']}]({rel(path, e['path'])}): {e['direction']}, qc {e['qc-status']}"
              for e in sorted(evidence, key=lambda e: e["path"])] or ["No evidence records from this file."]
    body = "\n".join(lines) + "\n"
    meta = {
        "assay": report.assay, "source-file": report.file, "sha256": report.sha256, "layout": report.layout,
        "sheets": [s.name for s in report.sheets], "hidden-sheets": [s.name for s in report.sheets if s.state != "visible"],
        "observations": len(report.observations), "qc-status": status, "qc-flags": qc_rules(mine),
    }
    meta["fingerprint"] = digest(body, meta)
    return path, body, meta


# --- compounds ----------------------------------------------------------------

COMPOUND_NOTES = {
    "CRL-0420": "Lead TDK1 inhibitor. Lot MAS-2611 from Mangrove Analytical Services.",
    "CRL-0388": "Earlier TDK1 series member.", "CRL-0417": "Backup TDK1 series member.",
    "CRL-0431": "Backup TDK1 series member.", "REF-7": "In-house reference inhibitor.",
}


def compound_page(compound: str, evidence: list[dict]) -> tuple[str, str, dict]:
    path = f"entities/compound/{compound}"
    lines = [f"# {compound}", "", COMPOUND_NOTES.get(compound, ""), "", "Target: TDK1 (fictional).", ""]
    by_assay: dict[str, list[dict]] = defaultdict(list)
    for e in evidence:
        by_assay[e["assay"]].append(e)
    for assay in sorted(by_assay):
        lines += [f"## {assay.capitalize()}", "", "| Evidence | Direction | QC | Cites |", "| --- | --- | --- | --- |"]
        for e in sorted(by_assay[assay], key=lambda e: e["path"]):
            lines.append(f"| [{md_cell(e['title'])}]({rel(path, e['path'])}) | {e['direction']} | {e['qc-status']} | "
                         f"`{md_cell(e['citation'])}` |")
        lines.append("")
    body = "\n".join(lines)
    meta = {"kind": "compound", "compound": compound, "target": "TDK1", "evidence-count": len(evidence)}
    meta["fingerprint"] = digest(body, meta)
    return path, body, meta


# --- landing ------------------------------------------------------------------

@dataclass
class LandResult:
    created: list[str] = field(default_factory=list)
    updated: list[str] = field(default_factory=list)
    sha_only: list[str] = field(default_factory=list)
    unchanged: list[str] = field(default_factory=list)
    blocked: list[tuple[str, list[str], str]] = field(default_factory=list)

    def summary(self) -> str:
        return (f"created {len(self.created)}, updated {len(self.updated)}, sha256 patched {len(self.sha_only)}, "
                f"unchanged {len(self.unchanged)}, blocked {len(self.blocked)}")


def ensure_template(space: str, template: dict, dry_run: bool) -> str:
    full = f"{space}/{template['path']}"
    if dry_run:
        return "dry-run"
    current = coco.page_get(full)
    if current and current.get("frontmatter") == template["frontmatter"] and \
            current.get("content", "").strip() == template["content"].strip():
        return "unchanged"
    coco.coco("page", "put", full, "-f", "-", "--title", template["title"],
              "--frontmatter", json.dumps(template["frontmatter"]), stdin=template["content"])
    return "written"


def existing_pages(space: str) -> dict[str, dict]:
    return {row["path"]: row["metadata"] for row in coco.query(space, "fingerprint:exists")}


def land(space: str, reports: list[WorkbookReport], candidates: list[Candidate], flags: list[dict],
         writer, dry_run: bool = False, out_dir: Path | None = None, force: bool = False) -> LandResult:
    """Land everything. `force` re-words every evidence claim even when nothing changed."""
    result = LandResult()
    existing = {} if dry_run else existing_pages(space)

    def write(path: str, title: str, body: str, meta: dict, template: str | None, note: str | None) -> None:
        full = f"{space}/{path}"
        if out_dir is not None:
            target = out_dir / f"{path}.md"
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_text(f"<!-- metadata: {json.dumps(meta, ensure_ascii=False)} -->\n{body}")
        if dry_run:
            result.created.append(path)
            return
        is_new = full not in existing
        coco.page_put(full, body, title=title, metadata=meta, template=template if is_new else None, note=note)
        (result.created if is_new else result.updated).append(path)

    # 1. Evidence: the model is only called for new or changed evidence.
    landed: list[dict] = []
    for c in candidates:
        full = f"{space}/{c.path}"
        current = existing.get(full)
        fp = c.fingerprint()
        if current and current.get("fingerprint") == fp and not force:
            if current.get("sha256") != c.sha256:
                coco.meta_patch(full, {"sha256": c.sha256})
                result.sha_only.append(c.path)
            else:
                result.unchanged.append(c.path)
            landed.append({**current, "path": c.path, "title": c.title})
            continue
        draft = writer.write(c)
        problems = check(draft, c.facts)
        if problems:
            result.blocked.append((c.path, problems, draft.claim))
            if current:  # the previous version still stands; keep listing it
                landed.append({**current, "path": c.path, "title": c.title})
            continue
        meta = evidence_metadata(c, draft.claim, writer.name)
        note = None
        if current:
            note = f"source changed: sha256 {current.get('sha256', '?')[:12]} -> {c.sha256[:12]}" \
                if current.get("sha256") != c.sha256 else "rebuilt: cited cells or QC flags changed"
        write(c.path, c.title, evidence_body(c, draft.claim, writer.name), meta, "evidence", note)
        landed.append({**meta, "path": c.path, "title": c.title})

    # 2. One assay-run page per workbook, linking to its evidence.
    for report in reports:
        mine = [e for e in landed if e["source-file"] == report.file]
        path, body, meta = run_page(report, flags, mine)
        _write_if_changed(existing, space, path, report.file, body, meta, "assay-run", write, result)

    # 3. One page per compound, listing its evidence.
    by_compound: dict[str, list[dict]] = defaultdict(list)
    for e in landed:
        by_compound[e["compound"]].append(e)
    for compound, evidence in sorted(by_compound.items()):
        path, body, meta = compound_page(compound, evidence)
        _write_if_changed(existing, space, path, compound, body, meta, None, write, result)
    return result


def _write_if_changed(existing, space, path, title, body, meta, template, write, result) -> None:
    current = existing.get(f"{space}/{path}")
    if current and current.get("fingerprint") == meta["fingerprint"]:
        result.unchanged.append(path)
        return
    write(path, title, body, meta, template, None)


__all__ = ["land", "LandResult", "ensure_template", "EVIDENCE_TEMPLATE", "ASSAY_RUN_TEMPLATE", "format_number"]
