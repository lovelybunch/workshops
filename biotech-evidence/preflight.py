"""Check your setup before the workshop: python preflight.py"""

from __future__ import annotations

import importlib.metadata as md
import os
import shutil
import sys

from shared import coco
from shared.env import ROOT, WORKBOOKS, load_dotenv, settings

ok = True


def check(label: str, passed: bool, hint: str = "") -> None:
    global ok
    ok &= passed
    print(f"  [{'ok' if passed else '!!'}] {label}{'' if passed or not hint else f'  ->  {hint}'}")


def main() -> None:
    load_dotenv()
    print("Local")
    check(f"Python {sys.version.split()[0]} (3.11+)", sys.version_info >= (3, 11))
    for pkg in ("openpyxl", "pydantic", "anthropic", "pytest"):
        try:
            check(f"{pkg} {md.version(pkg)}", True)
        except md.PackageNotFoundError:
            check(pkg, False, "pip install -r requirements.txt")
    check("node on PATH", shutil.which("node") is not None, "install Node.js 22+")
    check("coco CLI installed", (ROOT / "node_modules" / "coconut").exists(), "npm install")
    check(f"{len(list(WORKBOOKS.glob('*.xlsx')))} workbooks in data/workbooks", len(list(WORKBOOKS.glob("*.xlsx"))) == 7,
          "python data/generate.py")
    check(".env present", (ROOT / ".env").exists(), "cp .env.example .env")

    s = settings()
    print("Claude")
    if s.claude_provider == "mock":
        check("CLAUDE_PROVIDER=mock: offline rehearsal, no key needed", True)
    else:
        has_key = bool(os.environ.get("ANTHROPIC_API_KEY"))
        check(f"CLAUDE_PROVIDER=anthropic, model {s.claude_model}", True)
        check("ANTHROPIC_API_KEY set (or an `ant auth login` profile)", has_key or shutil.which("ant") is not None,
              "ant auth login, or set ANTHROPIC_API_KEY")

    print("Coconut")
    check("COCO_BASE_URL and COCO_API_KEY set", bool(os.environ.get("COCO_BASE_URL") and os.environ.get("COCO_API_KEY")),
          "fill them in .env")
    try:
        who = coco.coco("whoami")
        check(f"signed in as {who['principal']['kind']} {who['principal']['id'][:8]}", True)
        coco.coco("spaces", "pages", s.space)
        check(f"space {s.space!r} readable", True)
    except coco.CocoError as error:
        check("Coconut reachable", False, str(error))
    print("\nReady." if ok else "\nFix the items marked !! and run again.")
    sys.exit(0 if ok else 1)


if __name__ == "__main__":
    main()
