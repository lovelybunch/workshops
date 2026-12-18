"""Exercise 03: run the QC rules offline and see which evidence each flag holds.

    python 03-qc-gate/qc_report.py
    python 03-qc-gate/qc_report.py --rule unit-mismatch

No network, no model: the rules in shared/qc.py read observations and nothing else.
"""

from __future__ import annotations

import argparse
import sys
from collections import defaultdict
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from shared.pipeline import read  # noqa: E402


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--rule", help="only this rule")
    args = parser.parse_args()
    _, candidates, flags = read()

    by_rule: dict[str, list[dict]] = defaultdict(list)
    for f in flags:
        if not args.rule or f["rule"] == args.rule:
            by_rule[f["rule"]].append(f)
    for rule, items in sorted(by_rule.items(), key=lambda kv: (kv[1][0]["severity"] != "hold", kv[0])):
        print(f"\n{rule} ({items[0]['severity']}), {len(items)} flag(s)")
        for f in items:
            print(f"  {f['file']}  {', '.join(f['cells'])}\n    {f['message']}")

    held = [c for c in candidates if c.qc_status == "hold"]
    print(f"\n{len(held)} of {len(candidates)} evidence records land with qc-status=hold:")
    for c in held:
        rules = sorted({f["rule"] for f in c.qc_flags if f["severity"] == "hold"})
        print(f"  {c.path:52} {', '.join(rules)}")


if __name__ == "__main__":
    main()
