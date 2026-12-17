"""A thin wrapper over the published `coco` CLI (npm package `coconut`).

Every call runs `node <coco entry> ... --json --quiet` and parses stdout. The CLI's
documented exit codes become typed exceptions, so callers can catch "not found"
without string matching:

    2 usage/invalid input · 3 unreachable · 4 auth · 5 not found · 6 conflict
    7 permission denied · 8 rate limited · 9 server error · 1 anything else
"""

from __future__ import annotations

import json
import os
import shutil
import subprocess
from pathlib import Path
from typing import Any

from .env import ROOT, load_dotenv


class CocoError(RuntimeError):
    exit_code = 1

    def __init__(self, args: list[str], stderr: str) -> None:
        self.args_ = args
        self.stderr = stderr.strip()
        super().__init__(f"coco {' '.join(args[:2])} failed (exit {self.exit_code}): {self.stderr}")


class CocoUsageError(CocoError):
    exit_code = 2


class CocoUnreachable(CocoError):
    exit_code = 3


class CocoAuthError(CocoError):
    exit_code = 4


class CocoNotFound(CocoError):
    exit_code = 5


class CocoConflict(CocoError):
    exit_code = 6


class CocoPermissionDenied(CocoError):
    exit_code = 7


class CocoRateLimited(CocoError):
    exit_code = 8


class CocoServerError(CocoError):
    exit_code = 9


_BY_CODE = {cls.exit_code: cls for cls in (
    CocoUsageError, CocoUnreachable, CocoAuthError, CocoNotFound, CocoConflict,
    CocoPermissionDenied, CocoRateLimited, CocoServerError,
)}


def _entry() -> list[str]:
    """The installed CLI's entry point, run with node, so it works on every OS."""
    pkg = ROOT / "node_modules" / "coconut" / "package.json"
    if pkg.exists():
        bin_path = json.loads(pkg.read_text())["bin"]["coco"]
        node = shutil.which("node") or "node"
        return [node, str((pkg.parent / bin_path).resolve())]
    found = shutil.which("coco")
    if found:
        return [found]
    raise RuntimeError("coco CLI not found: run `npm install` in the workshop folder")


def coco(*args: str, stdin: str | None = None) -> Any:
    """Run one coco command and return its parsed JSON payload."""
    load_dotenv()
    argv = [*args, "--json", "--quiet"]
    proc = subprocess.run(
        [*_entry(), *argv],
        input=stdin,
        capture_output=True,
        text=True,
        env=os.environ.copy(),
        cwd=ROOT,
    )
    if proc.returncode != 0:
        raise _BY_CODE.get(proc.returncode, CocoError)(list(args), proc.stderr or proc.stdout)
    return json.loads(proc.stdout) if proc.stdout.strip() else None


def meta_arg(key: str, value: Any) -> list[str]:
    """`--metadata key=<json>`: JSON-encode every value so "0420" stays a string."""
    return ["--metadata", f"{key}={json.dumps(value, ensure_ascii=False)}"]


# --- the handful of commands the workshop uses -------------------------------

def page_get(path: str) -> dict | None:
    try:
        return coco("page", "get", path)
    except CocoNotFound:
        return None


def page_put(path: str, body: str, *, title: str, metadata: dict[str, Any],
             template: str | None = None, note: str | None = None) -> dict:
    args = ["page", "put", path, "-f", "-", "--title", title]
    if template:
        args += ["--template", template]
    if note:
        args += ["--note", note]
    for key, value in metadata.items():
        args += meta_arg(key, value)
    return coco(*args, stdin=body)


def meta_patch(path: str, values: dict[str, Any]) -> dict:
    args = ["meta", "patch", path]
    for key, value in values.items():
        args += ["--set", f"{key}={json.dumps(value, ensure_ascii=False)}"]
    return coco(*args)


def query(space: str, *filters: str, order_by: str | None = None, desc: bool = False,
          limit: int = 500) -> list[dict]:
    """`coco query`, following nextOffset until every row is in."""
    rows: list[dict] = []
    offset = 0
    while True:
        args = ["query", "--space", space, "--limit", str(limit), "--offset", str(offset)]
        for f in filters:
            args += ["--filter", f]
        if order_by:
            args += ["--order-by", order_by]
        if desc:
            args.append("--desc")
        payload = coco(*args)
        rows += payload["items"]
        if not payload.get("hasMore"):
            return rows
        offset = payload["nextOffset"]


def search(text: str, space: str, limit: int = 10) -> list[dict]:
    return coco("search", text, "--space", space, "--limit", str(limit))["items"]


def versions(path: str) -> dict:
    return coco("page", "versions", path)
