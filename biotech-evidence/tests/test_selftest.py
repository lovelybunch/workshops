"""Offline checks: no Coconut, no Claude. Run with `python -m pytest -q`."""

from __future__ import annotations

import subprocess
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from shared import claims, coco, qc  # noqa: E402
from shared.env import WORKBOOKS  # noqa: E402
from shared.excel import classify, formula_refs, parse_spec, sha256_file, split_unit  # noqa: E402
from shared.pages import evidence_body, rel  # noqa: E402
from shared.parsers import UnknownLayout, parse_workbook  # noqa: E402
from shared.pipeline import read  # noqa: E402


@pytest.fixture(scope="module")
def pipeline():
    return read()


def test_generator_is_deterministic(tmp_path):
    subprocess.run([sys.executable, str(ROOT / "data" / "generate.py"), "--out", str(tmp_path)],
                   check=True, capture_output=True)
    for committed in sorted(WORKBOOKS.glob("*.xlsx")):
        assert sha256_file(tmp_path / "workbooks" / committed.name) == sha256_file(committed), committed.name
    rev = tmp_path / "revisions" / "STB-0420-01_stability.xlsx"
    assert sha256_file(rev) == sha256_file(ROOT / "data" / "revisions" / rev.name)
    assert sha256_file(rev) != sha256_file(WORKBOOKS / rev.name)


def test_cell_classification():
    assert classify(99.1) == {"kind": "number", "value": 99.1}
    assert classify("<LOQ")["kind"] == "censored"
    assert classify(">10000") == {"kind": "censored", "text": ">10000", "value": 10000.0, "qualifier": ">", "unit": None}
    assert classify("99.6 %")["value"] == 99.6
    assert classify("#DIV/0!")["kind"] == "error"
    assert classify("n.d.")["kind"] == "text"
    assert classify(None)["kind"] == "empty"
    assert split_unit("Conc (ug/mL)") == ("Conc", "µg/mL")
    assert parse_spec("95.0 - 105.0") == {"low": 95.0, "high": 105.0}
    assert parse_spec("NMT 0.5 % w/w") == {"high": 0.5}
    assert formula_refs("=MAX('Buffer C pH 7.4'!E4:E6)", "Summary") == [("Buffer C pH 7.4", "E4:E6")]
    assert formula_refs('=IF(B4>=C4,"yes","no")', "Summary") == [("Summary", "B4"), ("Summary", "C4")]


def test_merged_headers_censored_and_formulas(pipeline):
    reports, _, _ = pipeline
    stb = next(r for r in reports if r.file.startswith("STB"))
    e9 = next(o for o in stb.observations if o.cell == "E9" and o.measure == "assay_pct_lc")
    assert e9.value == 93.8 and e9.context["condition"] == "40C/75%RH"  # condition came from merged E4:G4
    assert next(o for o in stb.observations if o.cell == "C6").kind == "censored"
    dr = next(r for r in reports if r.file.startswith("DR-"))
    e5 = next(o for o in dr.observations if o.cell == "E5")
    assert e5.formula == "=AVERAGE(B5:D5)" and abs(e5.value - 8.0333) < 1e-3


def test_hidden_sheet_skipped_unless_asked():
    path = WORKBOOKS / "SOL-0420-03_solubility.xlsx"
    assert not any(o.sheet_hidden for o in parse_workbook(path).observations)
    assert any(o.sheet_hidden for o in parse_workbook(path, include_hidden=True).observations)


def test_unknown_layout_refuses(tmp_path):
    from openpyxl import Workbook
    Workbook().save(tmp_path / "mystery.xlsx")
    with pytest.raises(UnknownLayout):
        parse_workbook(tmp_path / "mystery.xlsx")


def test_planted_problems_are_caught(pipeline):
    _, candidates, flags = pipeline
    rules = {(f["rule"], f["file"].split("_")[0]) for f in flags if f["severity"] == "hold"}
    assert ("unit-mismatch", "SOL-0420-03") in rules
    assert ("duplicate-sample-id", "SOL-0420-03") in rules
    assert ("out-of-spec", "STB-0420-01") in rules
    assert ("replicate-outlier", "DR-TDK1") in rules
    assert ("error-value", "misc") in rules
    held = {c.path for c in candidates if c.qc_status == "hold"}
    assert "evidence/CRL-0420/stability/40c-75rh-assay" in held
    assert "evidence/CRL-0420/stability/25c-60rh-assay" not in held
    assert "evidence/CRL-0431/potency/tdk1-ic50" in held
    assert "evidence/CRL-0420/potency/tdk1-ic50" not in held


def test_mock_claims_pass_and_sloppy_claims_fail(pipeline):
    _, candidates, _ = pipeline
    for c in candidates:
        assert claims.check(claims.MockWriter().write(c), c.facts) == [], c.path
        assert claims.check(claims.SloppyWriter().write(c), c.facts), c.path


def test_number_check_ignores_identifiers_and_allows_rounding():
    from shared.model import Fact
    facts = [Fact(ref="S!E5", role="mean", label="mean", value=8.0333)]
    ok = claims.ClaimDraft(claim="CRL-0420 on TDK1: mean IC50 8.0 nM, lot MAS-2611.", cited_refs=["S!E5"])
    assert claims.check(ok, facts) == []
    bad = claims.ClaimDraft(claim="mean IC50 8.3 nM", cited_refs=["S!E9"])
    assert len(claims.check(bad, facts)) == 2


def test_fingerprint_ignores_file_hash(pipeline):
    _, candidates, _ = pipeline
    c = candidates[0]
    before = c.fingerprint()
    c.sha256 = "0" * 64
    assert c.fingerprint() == before


def test_pages_link_relatively(pipeline):
    _, candidates, _ = pipeline
    assert rel("evidence/CRL-0420/stability/x", "entities/compound/CRL-0420") == "../../../entities/compound/CRL-0420"
    body = evidence_body(candidates[0], "claim", "mock")
    assert "](../../../entities/compound/" in body and candidates[0].citation in body


def test_coco_exit_codes_become_exceptions(monkeypatch):
    monkeypatch.setenv("COCO_BASE_URL", "http://127.0.0.1:9")  # nothing listens on the discard port
    monkeypatch.setenv("COCO_API_KEY", "selftest")
    with pytest.raises(coco.CocoUnreachable):
        coco.coco("page", "get", "nowhere/at-all")
