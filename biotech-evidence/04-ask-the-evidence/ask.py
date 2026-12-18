"""Exercise 04: ask the evidence a question and get an answer that cites cells.

    python 04-ask-the-evidence/ask.py "What supports the claim that CRL-0420 is stable at 25C for 6 months?"
    python 04-ask-the-evidence/ask.py "How potent is CRL-0431 against TDK1?"

Three steps:
  1. plan     the question becomes metadata filters plus search words (Claude, or a mock with regexes)
  2. retrieve `coco query` on the filters, `coco search` on the words, both in COCO_SPACE
  3. answer   grouped by direction and QC status; every line cites file!sheet!range and the page version

The answer is checked like a claim: each citation must be one of the retrieved
records and each number must appear in their claims.
"""

from __future__ import annotations

import json
import re
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from pydantic import BaseModel, Field  # noqa: E402

from shared import coco  # noqa: E402
from shared.claims import FALLBACK_BETA, ClaimDraft, check  # noqa: E402
from shared.env import settings  # noqa: E402
from shared.model import Fact  # noqa: E402

ASSAYS = ["potency", "stability", "quality", "solubility", "selectivity"]


class Plan(BaseModel):
    compound: str | None = Field(None, description="compound code such as CRL-0420, if the question names one")
    assay: str | None = Field(None, description=f"one of {', '.join(ASSAYS)}, if the question is about one")
    condition: str | None = Field(None, description="storage temperature such as 25C, for stability questions")
    search: str = Field(description="a few plain words for full-text search")


class Answer(BaseModel):
    answer: str
    citations: list[str] = Field(description="citation strings copied from the records used")


# --- 1. plan --------------------------------------------------------------------

def mock_plan(question: str) -> Plan:
    q = question.lower()
    compound = m.group(0).upper() if (m := re.search(r"\b(crl-\d{4}|ref-7)\b", q)) else None
    keywords = {"stability": ("stable", "stability", "shelf"), "potency": ("potent", "ic50", "inhibit"),
                "solubility": ("solub",), "selectivity": ("selectiv", "off-target"),
                "quality": ("lot", "spec", "certificate", "coa", "purity")}
    assay = next((a for a, words in keywords.items() if any(w in q for w in words)), None)
    condition = f"{m.group(1)}C" if (m := re.search(r"(\d{2})\s*°?\s*c\b", q)) else None
    words = [w for w in re.findall(r"[a-z0-9]+", q) if w not in {"what", "the", "that", "is", "at", "for", "of", "claim", "supports", "how", "does", "against"}]
    return Plan(compound=compound, assay=assay, condition=condition, search=" ".join(words[:6]))


def claude_plan(question: str) -> Plan:
    import anthropic

    response = anthropic.Anthropic().beta.messages.parse(
        model=settings().claude_model, max_tokens=2000, betas=[FALLBACK_BETA], fallbacks="default",
        output_config={"effort": "low"}, output_format=Plan,
        messages=[{"role": "user", "content": f"Turn this question about lab evidence into filters.\n\n{question}"}],
    )
    if response.parsed_output is None:
        raise SystemExit(f"no plan (stop_reason {response.stop_reason})")
    return response.parsed_output


# --- 2. retrieve ----------------------------------------------------------------

def retrieve(space: str, plan: Plan) -> tuple[list[dict], list[dict], list[dict]]:
    filters = ["claim:exists"]
    if plan.compound:
        filters.append(f"compound={plan.compound}")
    if plan.assay:
        filters.append(f"assay={plan.assay}")
    broad = coco.query(space, *filters)
    narrow = [r for r in broad if not plan.condition or plan.condition in str(r["metadata"].get("condition", ""))]
    hits = [h for h in coco.search(plan.search, space, limit=10) if "/evidence/" in h["path"]]
    return narrow, [r for r in broad if r not in narrow], hits


# --- 3. answer ------------------------------------------------------------------

def line(r: dict) -> str:
    m = r["metadata"]
    review = f", reviewed by {m['reviewed-by']}" if m.get("reviewed-by") else ""
    return f"- {m['claim']}\n  [{m['citation']}] ({r['path'].split('/', 1)[1]} v{r['version']}, qc {m['qc-status']}{review})"


def mock_answer(question: str, narrow: list[dict], related: list[dict]) -> Answer:
    usable = {"pass", "released"}
    groups = [
        ("Supports (QC pass or released)", [r for r in narrow if r["metadata"]["direction"] == "supports" and r["metadata"]["qc-status"] in usable]),
        ("Contradicts or inconclusive", [r for r in narrow if r["metadata"]["direction"] != "supports" and r["metadata"]["qc-status"] in usable]),
        ("On hold, not counted until reviewed", [r for r in narrow if r["metadata"]["qc-status"] == "hold"]),
        ("Related evidence under other conditions", related),
    ]
    parts = [f"Question: {question}", ""]
    for title, rows in groups:
        if rows:
            parts += [f"{title}:"] + [line(r) for r in rows] + [""]
    if not narrow:
        parts.append("No evidence records match. Nothing in the space supports or contradicts this yet.")
    cites = [r["metadata"]["citation"] for _, rows in groups for r in rows]
    return Answer(answer="\n".join(parts).strip(), citations=cites)


def claude_answer(question: str, narrow: list[dict], related: list[dict]) -> Answer:
    import anthropic

    records = [{"citation": r["metadata"]["citation"], "page": r["path"], "version": r["version"],
                **{k: r["metadata"][k] for k in ("claim", "direction", "strength", "qc-status") if k in r["metadata"]}}
               for r in narrow + related]
    response = anthropic.Anthropic().beta.messages.parse(
        model=settings().claude_model, max_tokens=4000, betas=[FALLBACK_BETA], fallbacks="default",
        output_config={"effort": "medium"}, output_format=Answer,
        system=("Answer from these evidence records only. Group by direction. Records with qc-status hold "
                "are not support: list them separately. After each statement put its citation in square "
                "brackets, copied exactly. Copy numbers from the claims; do not compute new ones."),
        messages=[{"role": "user", "content": f"Question: {question}\n\nRecords:\n{json.dumps(records, indent=1, ensure_ascii=False)}"}],
    )
    if response.parsed_output is None:
        raise SystemExit(f"no answer (stop_reason {response.stop_reason})")
    return response.parsed_output


def verify(answer: Answer, records: list[dict], question: str) -> list[str]:
    """Citations must be retrieved records; numbers must come from their claims (or the question)."""
    known = {r["metadata"]["citation"] for r in records}
    problems = [f"unknown citation {c!r}" for c in answer.citations if c not in known]
    facts = [Fact(ref=r["metadata"]["citation"], role="claim", label="", text=r["metadata"]["claim"]) for r in records]
    facts += [Fact(ref="question", role="q", label="", text=question)]
    facts += [Fact(ref="version", role="v", label="", value=r["version"]) for r in records]
    text = re.sub(r"\[[^\]]*\]|\([^)]*v\d+[^)]*\)", " ", answer.answer)  # citations and page refs are not claims
    return problems + check(ClaimDraft(claim=text, cited_refs=[]), facts)


def main() -> None:
    question = " ".join(sys.argv[1:]) or "What supports the claim that CRL-0420 is stable at 25C for 6 months?"
    s = settings()
    use_claude = s.claude_provider == "anthropic"
    plan = claude_plan(question) if use_claude else mock_plan(question)
    print(f"plan ({s.claude_provider}): {plan.model_dump_json()}")
    narrow, related, hits = retrieve(s.space, plan)
    print(f"retrieved: {len(narrow)} matching, {len(related)} related, {len(hits)} full-text hits "
          f"({', '.join(h['path'].split('/', 1)[1] for h in hits[:3])}{'...' if len(hits) > 3 else ''})\n")
    answer = claude_answer(question, narrow, related) if use_claude else mock_answer(question, narrow, related)
    print(answer.answer)
    problems = verify(answer, narrow + related, question)
    print("\ncheck: " + ("every citation and number traced to a record" if not problems else "; ".join(problems)))
    if problems:
        sys.exit(1)


if __name__ == "__main__":
    main()
