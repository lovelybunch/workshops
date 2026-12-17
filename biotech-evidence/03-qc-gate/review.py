"""Exercise 03: a reviewer releases or rejects a held record.

    python 03-qc-gate/review.py release evidence/CRL-0431/potency/tdk1-ic50 --by "N. Okafor" \
        --note "Rep 2 excluded from decisions until the repeat; mean kept as reported."
    python 03-qc-gate/review.py reject evidence/CRL-0420/solubility/buffer-c --by "P. Moana" \
        --note "Units wrong on Buffer C. Waiting for a corrected export."

This is `coco meta patch`: metadata only, no new page version. The decision
stays until the cited cells change; then the pipeline resets qc-status to what
the rules say and the record goes back through review.
"""

from __future__ import annotations

import argparse
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from shared import coco  # noqa: E402
from shared.env import settings  # noqa: E402


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("decision", choices=["release", "reject"])
    parser.add_argument("path", help="page path inside the space, e.g. evidence/CRL-0431/potency/tdk1-ic50")
    parser.add_argument("--by", required=True)
    parser.add_argument("--note", required=True)
    args = parser.parse_args()
    full = f"{settings().space}/{args.path}"
    current = coco.coco("meta", "get", full)["metadata"]
    if current.get("qc-status") not in {"hold", "released", "rejected"}:
        raise SystemExit(f"{args.path} is qc-status={current.get('qc-status')}; only held records need review")
    status = {"release": "released", "reject": "rejected"}[args.decision]
    coco.meta_patch(full, {"qc-status": status, "reviewed-by": args.by, "review-note": args.note})
    print(f"{args.path}: qc-status {current['qc-status']} -> {status} (metadata only, no new version)")


if __name__ == "__main__":
    main()
