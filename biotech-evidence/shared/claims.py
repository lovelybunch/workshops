"""Claim writers (Claude or an offline mock) and the check that guards them.

The writer gets normalized facts (cell ref, label, the value as the cell shows
it) and returns one or two sentences plus the refs it used. It never sees the
workbook. `check()` then extracts every number from the claim and requires each
to match a cited cell. One stray digit and the evidence does not land.
"""

from __future__ import annotations

import json
import re

from pydantic import BaseModel, Field

from .env import Settings
from .model import Fact, format_number

FALLBACK_BETA = "server-side-fallback-2026-07-01"

SYSTEM = """You write evidence claims for a lab's evidence register.
You get a proposition, a direction (supports, contradicts or inconclusive) and the
facts: spreadsheet cells with a ref, a label and the value exactly as the cell shows it.
Write one or two plain sentences stating what the cells show.
Use only these facts. Copy numbers as shown; you may round to fewer decimals but never
change a digit, convert a unit or compute a new number. Keep text values such as <LOQ,
>10000 or #VALUE! as they are. Do not speculate about causes.
List in cited_refs every ref whose value you used."""


class ClaimDraft(BaseModel):
    claim: str = Field(description="One or two sentences, numbers copied from the facts")
    cited_refs: list[str] = Field(description="Refs of the facts used, e.g. 'Stability data!B9'")


def facts_payload(candidate) -> dict:
    return {
        "proposition": candidate.proposition,
        "direction": candidate.direction,
        "compound": candidate.compound,
        "facts": [{"ref": f.ref, "label": f.label, "shows": f.display(), "unit": f.unit} for f in candidate.facts],
    }


# --- the check ----------------------------------------------------------------

IDENTIFIER = re.compile(r"\b(?:[A-Za-z]+\d+[A-Za-z0-9]*|[A-Z][A-Za-z0-9]*(?:-[A-Za-z0-9]+)+)\b")
NUMBER = re.compile(r"(?<![\w.])-?\d+(?:,\d{3})*(?:\.\d+)?")


def numbers_in(text: str) -> list[str]:
    """Numbers as written, after removing identifiers such as CRL-0420, TDK1 or SOL03-B-R2."""
    return NUMBER.findall(IDENTIFIER.sub(" ", text))


def allowed_numbers(facts: list[Fact]) -> list[float]:
    out: list[float] = []
    for f in facts:
        if f.value is not None:
            out.append(f.value)
        for token in numbers_in(f.text or "") + numbers_in(f.label):
            out.append(float(token.replace(",", "")))
    return out


def check(draft: ClaimDraft, facts: list[Fact]) -> list[str]:
    """Problems with a draft; empty means it may land."""
    problems = []
    refs = {f.ref for f in facts}
    for ref in draft.cited_refs:
        if ref not in refs:
            problems.append(f"cites {ref!r}, which is not one of the facts")
    allowed = allowed_numbers(facts)
    for token in numbers_in(draft.claim):
        number = float(token.replace(",", ""))
        decimals = len(token.split(".")[1]) if "." in token else 0
        tolerance = 0.5 * 10**-decimals + 1e-9  # rounding to the precision written is fine
        if not any(abs(number - a) <= tolerance for a in allowed):
            problems.append(f"number {token} does not match any cited cell")
    if not draft.claim.strip():
        problems.append("empty claim")
    return problems


# --- writers ------------------------------------------------------------------

class MockWriter:
    """Deterministic, offline. Words the claim from the facts with fixed templates."""

    name = "mock"

    def write(self, candidate) -> ClaimDraft:
        f = {fact.role: fact for fact in candidate.facts}
        show = lambda role: f[role].display()  # noqa: E731
        used = list(f)
        if candidate.assay == "stability":
            label = f["value_0m"].label.split(" at ")[0]
            unit = f["value_0m"].unit or ""
            condition = show("condition")
            last = max(int(r.removeprefix("value_").removesuffix("m")) for r in f if r.startswith("value_"))
            verdict = "within" if candidate.direction == "supports" else "outside"
            claim = (f"At {condition}, {label} went from {show('value_0m')} at T0 to "
                     f"{show(f'value_{last}m')} {unit} at {show(f'tp_{last}m')}, "
                     f"{verdict} the {show('spec')} specification.")
            if "loq" in f:
                claim += f" {show('loq')}."
        elif candidate.assay == "potency":
            claim = (f"{candidate.compound} inhibited TDK1 with a mean IC50 of {f['mean'].value:.1f} nM "
                     f"(SD {f['sd'].value:.1f} nM, n = {show('n')}; replicates "
                     f"{show('rep1')}, {show('rep2')} and {show('rep3')} nM).")
        elif candidate.assay == "quality":
            claim = (f"Lot {show('lot')} {show('test')}: result {show('result')} against a "
                     f"specification of {show('spec')}.")
        elif candidate.assay == "solubility":
            claim = (f"In {show('buffer')} the summary sheet reports a maximum solubility of "
                     f"{show('max')} {f['max'].unit} against a target of {show('target')} {f['target'].unit} "
                     f"(meets target: {show('meets')}).")
        elif candidate.assay == "selectivity":
            ic50 = ", ".join(f"{fact.label.split(' ')[0]} {fact.display()}" for fact in candidate.facts
                             if fact.role.startswith("ic50_"))
            ratios = ", ".join(f"{fact.label} {fact.display()}" for fact in candidate.facts
                               if fact.role.startswith("ratio_"))
            claim = f"{candidate.compound} IC50 values (nM): {ic50}; ratios as the workbook shows them: {ratios}."
        else:
            raise ValueError(f"no template for {candidate.assay}")
        return ClaimDraft(claim=claim, cited_refs=[f[r].ref for r in used])


class SloppyWriter(MockWriter):
    """Re-types one number the way a tired human (or a model) might: swaps two digits."""

    name = "sloppy"

    def write(self, candidate) -> ClaimDraft:
        draft = super().write(candidate)
        measured = [f.value for f in candidate.facts if not f.context and f.value is not None]
        for t in numbers_in(draft.claim):
            if not any(abs(float(t) - v) < 0.05 for v in measured):
                continue  # only re-type measured values, not headers or specs
            digits = [i for i, ch in enumerate(t) if ch.isdigit()]
            if len(digits) >= 2 and t[digits[-2]] != t[digits[-1]]:
                i, j = digits[-2], digits[-1]
                swapped = t[:i] + t[j] + t[i + 1:j] + t[i] + t[j + 1:]
                draft.claim = re.sub(rf"(?<![\w.]){re.escape(t)}(?![\d])", swapped, draft.claim, count=1)
                break
        return draft


class ClaudeWriter:
    """Claude, with structured output validated by pydantic."""

    name = "anthropic"

    def __init__(self, settings: Settings) -> None:
        import anthropic

        self.client = anthropic.Anthropic()  # ANTHROPIC_API_KEY, or an `ant auth login` profile
        self.model = settings.claude_model

    def write(self, candidate) -> ClaimDraft:
        response = self.client.beta.messages.parse(
            model=self.model,
            max_tokens=2000,
            betas=[FALLBACK_BETA],
            fallbacks="default",
            output_config={"effort": "low"},
            output_format=ClaimDraft,
            system=SYSTEM,
            messages=[{"role": "user", "content": json.dumps(facts_payload(candidate), ensure_ascii=False, indent=1)}],
        )
        if response.stop_reason == "refusal":
            raise RuntimeError(f"declined: {response.stop_details}")
        if response.parsed_output is None:
            raise RuntimeError(f"no structured output (stop_reason {response.stop_reason})")
        return response.parsed_output


def writer(settings: Settings, override: str | None = None):
    name = override or settings.claude_provider
    if name == "sloppy":
        return SloppyWriter()
    if name == "anthropic":
        return ClaudeWriter(settings)
    return MockWriter()
