"""Exercise 03: the review queue is a metadata query.

    python 03-qc-gate/review_queue.py

Runs `coco query --filter qc-status=hold --filter assay:exists` in your space and
prints each held record with its flags, plus any lab notebook comment that
mentions the same source file. The notebook text helps the reviewer; it never
changes a number.
"""

from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from shared import coco  # noqa: E402
from shared.env import WORKBOOKS, settings  # noqa: E402
from shared.parsers import parse_workbook  # noqa: E402


def notebook_comments() -> dict[str, list[str]]:
    report = parse_workbook(next(WORKBOOKS.glob("ELN_index_*.xlsx")))
    out: dict[str, list[str]] = {}
    for o in report.observations:
        out.setdefault(str(o.context["linked_file"]), []).append(f"{o.context['entry']} ({o.context['scientist']}): {o.text}")
    return out


def main() -> None:
    space = settings().space
    rows = coco.query(space, "qc-status=hold", "claim:exists", order_by="assay")
    comments = notebook_comments()
    print(f"{len(rows)} evidence record(s) on hold in {space}:\n")
    for row in rows:
        m = row["metadata"]
        print(f"{row['path']}  (v{row['version']})")
        print(f"  {m['direction']}: {m['claim']}")
        print(f"  cites {m['citation']}  flags: {', '.join(m.get('qc-flags', []))}")
        for note in comments.get(m["source-file"], []):
            print(f"  notebook: {note}")
        print()
    released = coco.query(space, "qc-status=released")
    if released:
        print(f"Released after review: {', '.join(r['path'].split('/', 1)[1] for r in released)}")


if __name__ == "__main__":
    main()
