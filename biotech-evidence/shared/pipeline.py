"""The whole path from workbooks to pages, used by exercises 02, 03 and 04."""

from __future__ import annotations

from pathlib import Path

from . import claims, evidence, pages, qc
from .env import OUT, WORKBOOKS, settings
from .parsers import parse_all


def read(folder: Path = WORKBOOKS):
    reports = parse_all(folder)
    candidates = evidence.build(reports, folder)
    flags = qc.run(reports)
    qc.attach(candidates, flags)
    return reports, candidates, flags


def land(*, writer_name: str | None = None, dry_run: bool = False, force: bool = False,
         verbose: bool = True) -> pages.LandResult:
    s = settings()
    reports, candidates, flags = read()
    writer = claims.writer(s, writer_name)
    if verbose:
        print(f"{len(reports)} workbooks, {len(candidates)} evidence candidates, {len(flags)} QC flags; "
              f"claim writer: {writer.name}; space: {s.space}{' (dry run)' if dry_run else ''}")
    for template in (pages.EVIDENCE_TEMPLATE, pages.ASSAY_RUN_TEMPLATE):
        state = pages.ensure_template(s.space, template, dry_run)
        if verbose:
            print(f"  template {template['path']}: {state}")
    result = pages.land(s.space, reports, candidates, flags, writer, dry_run=dry_run,
                        out_dir=OUT / "pages" if dry_run else None, force=force)
    return result
