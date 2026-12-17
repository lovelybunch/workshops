#!/usr/bin/env bash
# The whole workshop, end to end, offline models (mock) against your Coconut.
# Resets decisions first, so it is safe to run again and again.
#
#   ./scripts/rehearse.sh
set -euo pipefail
cd "$(dirname "$0")/.."
export DECIDE_PROVIDER=mock JUDGE_PROVIDER=mock

run() { printf '\n\033[1m######## %s\033[0m\n' "$*" >&2; "$@"; }

run ./scripts/selftest.sh
run ./scripts/seed.sh --reset
run ./01-triage/triage.sh
run ./01-triage/triage.sh                       # nothing left to decide: look-ups only
run ./02-decision-hygiene/hygiene.sh
run ./02-decision-hygiene/hygiene.sh            # evidence unchanged: no request
run ./03-freshness-gate/freshness.sh --race     # a crew member edits mid-write: exit 6, re-judge
run ./03-freshness-gate/freshness.sh            # cached verdicts
run ./04-calibration/review.sh
run ./04-calibration/calibrate.sh
run ./04-calibration/calibrate.sh --split test
THRESHOLDS_FILE=out/thresholds.proposed.json run ./01-triage/triage.sh --reband
run ./05-ensemble-cost/compare.sh
printf '\nRehearsal complete.\n' >&2
