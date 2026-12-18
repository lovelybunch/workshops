#!/usr/bin/env bash
# Offline checks: no Coconut, no network, no keys. Run before a session and in CI.
#
#   ./scripts/selftest.sh
set -euo pipefail
source "$(dirname "$0")/../lib/common.sh"
cd "$DM_ROOT"

fails=0
ok()   { printf '   ok    %s\n' "$*" >&2; }
fail() { printf '   FAIL  %s\n' "$*" >&2; fails=$((fails + 1)); }
check() { local what="$1"; shift; if "$@" >/dev/null 2>&1; then ok "$what"; else fail "$what"; fi; }

step "Syntax"
for f in lib/*.sh scripts/*.sh 0*/*.sh; do check "bash -n $f" bash -n "$f"; done
for f in specs/*.json templates/*.json policy/*.json data/*.json; do check "json $f" jq empty "$f"; done
for m in policy metrics fmt; do check "jq module lib/$m.jq" jqm -n "include \"$m\"; 1"; done

step "decide (node --test)"
if node --test test/*.test.mjs > "$WORK/node-test.txt" 2>&1; then
  ok "$(grep -E '^# pass' "$WORK/node-test.txt" | sed 's/# //') unit tests"
else
  cat "$WORK/node-test.txt" >&2; fail "unit tests"
fi

step "Specs agree with the record types (the API would reject a mismatch at write time)"
options() { jq -c --arg k "$2" '.frontmatter.metadataSchema.fields[] | select(.key == $k) | .options' "templates/$1.json"; }
route_options="$(jq -c '.questions[] | select(.name == "route") | [.options[].value]' specs/triage.json)"
for key in route gold-route review-route judge-route keyword-route; do
  check "ticket.$key options = triage route options" test "$(options ticket "$key")" == "$route_options"
done
levels="$(jq -c '.questions[] | select(.name == "staleness") | [.levels[].value]' specs/freshness.json)"
check "handbook.freshness options = staleness levels" test "$(options handbook freshness)" == "$levels"
check "thresholds order = staleness levels" test "$(jq -c .freshness.staleness.order policy/thresholds.json)" == "$levels"
for spec in triage hygiene freshness; do
  missing="$(jq -r --slurpfile t policy/thresholds.json --arg s "$spec" '.questions[].name | select($t[0][$s][.] == null)' "specs/$spec.json")"
  check "every $spec question has thresholds" test -z "$missing"
done
check "every choice question has a fallback option" \
  jq -e '[.questions[] | select(.type == "choice") | any(.options[]; .fallback == true)] | all' specs/triage.json

step "Policy and metrics (lib/*.jq) on known values"
expect() { # <what> <jq program> <expected>
  local got; got="$(jqm -n -c "$2")"
  if [[ "$got" == "$3" ]]; then ok "$1"; else fail "$1: got $got, want $3"; fi
}
expect "choice: confident is auto" 'include "policy"; {answer: "boats", confidence: 0.9} | band({type: "choice", auto: 0.85, review: 0.4, fallback: "other"})' '"auto"'
expect "choice: fallback never auto" 'include "policy"; {answer: "other", confidence: 0.99} | band({type: "choice", auto: 0.85, review: 0.4, fallback: "other"})' '"review"'
expect "choice: low is abstain" 'include "policy"; {answer: "boats", confidence: 0.3} | band({type: "choice", auto: 0.85, review: 0.4, fallback: "other"})' '"abstain"'
expect "yes/no: middle is review" 'include "policy"; {probabilities: {yes: 0.5}} | band({type: "predicate", yes: 0.7, no: 0.3})' '"review"'
expect "yes/no: confident no is auto" 'include "policy"; {probabilities: {yes: 0.1}} | band({type: "predicate", yes: 0.7, no: 0.3})' '"auto"'
expect "worst band" 'include "policy"; ["auto", "review"] | worst_band' '"review"'
expect "unbanner" 'include "policy"; "<!-- freshness-banner -->\n> x\n<!-- /freshness-banner -->\n\nbody" | unbanner' '"body"'
expect "Brier: perfect is 0" 'include "metrics"; [{p: 1, y: 1, w: 1}, {p: 0, y: 0, w: 1}] | brier' '0'
expect "Brier: always 0.5 is 0.25" 'include "metrics"; [{p: 0.5, y: 1, w: 1}, {p: 0.5, y: 0, w: 1}] | brier' '0.25'
expect "Brier: weights count" 'include "metrics"; [{p: 1, y: 0, w: 3}, {p: 1, y: 1, w: 1}] | brier' '0.75'
expect "ECE: calibrated bins score 0" 'include "metrics"; [{p: 0.75, y: 1, w: 1}, {p: 0.75, y: 1, w: 1}, {p: 0.75, y: 1, w: 1}, {p: 0.75, y: 0, w: 1}] | ece(10)' '0'
expect "tune_upper finds the loosest safe cut" 'include "metrics"; [{p: 0.9, y: 1, w: 1}, {p: 0.8, y: 1, w: 1}, {p: 0.7, y: 0, w: 1}] | tune_upper(0.95; 1) | .t' '0.8'
expect "tune_lower respects the miss rate" 'include "metrics"; [{p: 0.1, y: 0, w: 1}, {p: 0.2, y: 0, w: 1}, {p: 0.3, y: 1, w: 1}] | tune_lower(0; 1) | .t' '0.2'

step "decide CLI, offline"
jq -c '.[] | {id: .slug, input: .body}' data/tickets.json > "$WORK/items.jsonl"
DECIDE_PROVIDER=mock decide --spec specs/triage.json --jsonl < "$WORK/items.jsonl" > "$WORK/a.jsonl"
DECIDE_PROVIDER=mock decide --spec specs/triage.json --jsonl < "$WORK/items.jsonl" > "$WORK/b.jsonl"
check "one output line per ticket" test "$(wc -l < "$WORK/a.jsonl")" -eq "$(wc -l < "$WORK/items.jsonl")"
check "mock output is identical run to run" cmp -s "$WORK/a.jsonl" "$WORK/b.jsonl"
check "plain-text input works" sh -c 'echo "The ferry left without us" | node bin/decide.mjs --spec specs/triage.json | jq -e ".answers[0].answer == \"boats\""'
check "unknown provider fails per item, exit 1" sh -c '! echo x | node bin/decide.mjs --spec specs/triage.json --provider nope'
check "bad spec is a usage error (exit 2)" sh -c 'echo "{}" > "$0/bad.json"; echo x | node bin/decide.mjs --spec "$0/bad.json"; [ $? -eq 2 ]' "$WORK"

step "Hygiene"
emdash="$(printf '\342\200\224')"
check "no em dashes in docs or scripts" sh -c '! grep -rn "$0" --include="*.md" --include="*.sh" --include="*.mjs" --include="*.jq" --include="*.json" . --exclude-dir=node_modules' "$emdash"
check ".env.example holds placeholders only" sh -c '! grep -E "coco_[A-Za-z0-9]{8,}|localhost" .env.example'

echo >&2
if (( fails > 0 )); then die "$fails check(s) failed"; fi
say "All offline checks passed."
