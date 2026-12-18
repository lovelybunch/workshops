"""Settings, read from the environment and an optional .env file in the workshop folder."""

from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
WORKBOOKS = ROOT / "data" / "workbooks"
REVISIONS = ROOT / "data" / "revisions"
OUT = ROOT / "out"


def load_dotenv(path: Path = ROOT / ".env") -> None:
    """Minimal .env loader: KEY=value lines, no interpolation. Real env vars win."""
    if not path.exists():
        return
    for line in path.read_text().splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, value = line.split("=", 1)
        os.environ.setdefault(key.strip(), value.strip().strip('"').strip("'"))


@dataclass(frozen=True)
class Settings:
    space: str
    claude_provider: str  # "mock" or "anthropic"
    claude_model: str


def settings() -> Settings:
    load_dotenv()
    provider = os.environ.get("CLAUDE_PROVIDER", "mock").strip().lower()
    if provider not in {"mock", "anthropic"}:
        raise SystemExit(f"CLAUDE_PROVIDER must be mock or anthropic, not {provider!r}")
    return Settings(
        space=os.environ.get("COCO_SPACE", "assay-atoll"),
        claude_provider=provider,
        claude_model=os.environ.get("CLAUDE_MODEL", "claude-opus-5-5"),
    )
