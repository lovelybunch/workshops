"""Exercise 04: a workbook gets revised. Re-run, and watch versions instead of duplicates.

    python 04-ask-the-evidence/revise.py            # swap in rev B of the stability study, re-land
    python 04-ask-the-evidence/revise.py --restore  # put rev A back (regenerates data/) and re-land

Rev B re-integrates one cell (25°C, 6 M total impurities: 0.42 -> 0.46) and adds a
note row. The file's sha256 changes, so:

  - the impurity record whose cells changed gets a NEW VERSION of the same page,
    with a revision note naming the old and new sha256, and goes back to the rules for QC;
  - the other five stability records cite unchanged cells: only their `sha256`
    metadata moves, with no new version and no model call;
  - the assay-run page for the file gets a new version (its sha256 and notes changed).
"""

from __future__ import annotations

import argparse
import shutil
import subprocess
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from shared import coco  # noqa: E402
from shared.env import REVISIONS, ROOT, WORKBOOKS, settings  # noqa: E402
from shared.excel import sha256_file  # noqa: E402
from shared.pipeline import land  # noqa: E402

FILE = "STB-0420-01_stability.xlsx"
WATCH = "evidence/CRL-0420/stability/25c-60rh-total-impurities"


def show_page(space: str) -> None:
    meta = coco.coco("meta", "get", f"{space}/{WATCH}")["metadata"]
    history = coco.versions(f"{space}/{WATCH}")
    print(f"\n{WATCH}: v{history['currentVersion']}, sha256 {meta['sha256'][:12]}, qc {meta['qc-status']}")
    print(f"  claim: {meta['claim']}")
    for v in history["items"][:3]:
        print(f"  v{v['version']}  {v['createdAt'][:19]}  {v.get('note') or ''}")


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--restore", action="store_true", help="go back to rev A")
    args = parser.parse_args()
    space = settings().space
    current = WORKBOOKS / FILE
    before = sha256_file(current)

    if args.restore:
        subprocess.run([sys.executable, str(ROOT / "data" / "generate.py")], check=True, stdout=subprocess.DEVNULL)
    else:
        shutil.copyfile(REVISIONS / FILE, current)
    after = sha256_file(current)
    print(f"{FILE}\n  sha256 before {before[:16]}\n  sha256 after  {after[:16]}"
          f"  {'(no change)' if before == after else '(changed)'}\n")

    result = land()
    for path in result.updated:
        print(f"  ~ new version: {path}")
    for path in result.sha_only:
        print(f"  # sha256 patched, same version: {path}")
    print(result.summary())
    show_page(space)


if __name__ == "__main__":
    main()
