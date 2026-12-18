"""Exercise 02: turn observations into evidence pages in your Coconut space.

    python 02-evidence-records/land.py --dry-run            # render to out/pages/, no network
    python 02-evidence-records/land.py                      # land in COCO_SPACE
    python 02-evidence-records/land.py --writer sloppy --force   # watch the number check block it

Each evidence page is a typed record (template `evidence`) whose metadata names
the file, sheet, range and file sha256 it rests on. The claim sentence comes
from the claim writer (Claude, or the offline mock); every number in it must
match a cited cell or the page does not land.
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from shared.pipeline import land  # noqa: E402


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--dry-run", action="store_true", help="render pages to out/pages/ and write nothing")
    parser.add_argument("--writer", choices=["mock", "sloppy", "anthropic"],
                        help="claim writer (default: CLAUDE_PROVIDER from .env)")
    parser.add_argument("--force", action="store_true", help="re-word every claim, even if nothing changed")
    args = parser.parse_args()

    result = land(writer_name=args.writer, dry_run=args.dry_run, force=args.force)
    for path in result.created:
        print(f"  + {path}")
    for path in result.updated:
        print(f"  ~ {path}")
    for path in result.sha_only:
        print(f"  # {path} (sha256 patched, no new version)")
    for path, problems, claim in result.blocked:
        print(f"  ! BLOCKED {path}\n      claim: {claim}\n      " + "\n      ".join(problems))
    print(result.summary())
    if result.blocked:
        sys.exit(1)


if __name__ == "__main__":
    main()
