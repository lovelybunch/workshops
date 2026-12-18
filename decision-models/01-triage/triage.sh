#!/usr/bin/env bash
# 01 · Triage: route every ticket with one choice question ("which team?") and
# one yes/no question ("urgent?"), turn probabilities into three bands with
# thresholds kept in code, and write the decision back as typed metadata.
#
#   ./01-triage/triage.sh               # decide every ticket that has no route yet
#   ./01-triage/triage.sh --limit 10    # only the first ten (handy on a paid provider)
#   ./01-triage/triage.sh --redo        # decide again, even tickets that have a route
#   ./01-triage/triage.sh --reband      # new thresholds, stored probabilities: no model calls
set -euo pipefail
source "$(dirname "$0")/../lib/common.sh"

limit=0 redo=0 reband=0
while (( $# )); do
  case "$1" in
    --limit) limit="$2"; shift 2 ;;
    --redo) redo=1; shift ;;
    --reband) reband=1; shift ;;
    *) die "unknown argument: $1" ;;
  esac
done

# policy: decide output (JSON lines) in, metadata patches out. Bands come from
# lib/policy.jq and the thresholds file; nothing here calls a model.
policy() {
  jqm -c --slurpfile T "$THRESHOLDS_FILE" --arg at "$(now_iso)" --arg thr "$THRESHOLDS_REF" '
    include "policy";
    select(.error | not)
    | $T[0].triage as $t
    | answer("route") as $r | answer("urgent") as $u
    | ($r | band($t.route)) as $rb | ($u | band($t.urgent)) as $ub
    | {path: .id, set: {
        route: $r.answer, "route-p": $r.confidence, "route-band": $rb, "route-probs": $r.probabilities,
        urgent: ($u.answer == "yes"), "urgent-p": $u.probabilities.yes, "urgent-band": $ub,
        band: ([$rb, $ub] | worst_band),
        "decided-by": "\(.provider):\(.model)", "decision-spec": .spec,
        thresholds: $thr, "decided-at": $at}}'
}

if (( reband )); then
  step "Re-band: stored probabilities, current thresholds ($THRESHOLDS_REF), zero model calls"
  coco_query_all --filter template=ticket --filter route:exists \
    | jq -c '.[] | .metadata as $m | {id: .path, answers: [
        {name: "route", type: "choice", answer: $m.route, confidence: $m["route-p"], probabilities: $m["route-probs"]},
        {name: "urgent", type: "predicate", answer: (if $m.urgent then "yes" else "no" end),
         probabilities: {yes: $m["urgent-p"], no: (1 - $m["urgent-p"])}}]}' \
    | policy | jq -c '{path, set: (.set | {"route-band", "urgent-band", band, thresholds})}' > "$WORK/patches.jsonl"
  jq -r '.set.band' "$WORK/patches.jsonl" | sort | uniq -c | sed 's/^ */   /' >&2
  apply_patches < "$WORK/patches.jsonl"
  say "   $(wc -l < "$WORK/patches.jsonl" | tr -d ' ') ticket(s) re-banded"
  exit 0
fi

load_spec triage
note "space $SPACE · spec $SPEC_REF · $THRESHOLDS_REF · provider $DECIDE_PROVIDER"

step "1. What needs a decision? A metadata query, not a model call"
filters=(--filter template=ticket)
(( redo )) || filters+=(--filter route:missing)
coco_query_all "${filters[@]}" --order-by received-at | jq -r '.[].path' > "$WORK/todo.txt"
if (( limit > 0 )); then head -n "$limit" "$WORK/todo.txt" > "$WORK/head.txt"; mv "$WORK/head.txt" "$WORK/todo.txt"; fi
n=$(wc -l < "$WORK/todo.txt" | tr -d ' ')
say "   $n ticket(s) without a route"

if (( n > 0 )); then
  step "2. Evidence: each ticket's text (coco page get --json, $DM_PARALLEL at a time)"
  fetch_pages < "$WORK/todo.txt" \
    | jq -c '{id: .path, input: "Subject: \(.title)\n\n\(.content)"}' > "$WORK/items.jsonl"
  note "e.g. $(head -1 "$WORK/items.jsonl" | jq -r '.input | gsub("\n+"; " / ") | .[0:90]')"

  step "3. Ask: $n request(s), $(jq '.questions | length' "$SPEC_FILE") typed questions each"
  decide --spec "$SPEC_FILE" --spec-ref "$SPEC_REF" --jsonl < "$WORK/items.jsonl" > "$WORK/answers.jsonl"
  errors=$(jq -s 'map(select(.error)) | length' "$WORK/answers.jsonl")
  (( errors == 0 )) || warn "$errors request(s) failed; those tickets keep no route and are retried next run"
  note "e.g. $(jq -c 'select(.error | not) | .answers[0] | {answer, confidence, probabilities}' "$WORK/answers.jsonl" | head -1)"

  step "4. Policy: probabilities to bands (lib/policy.jq, $THRESHOLDS_REF)"
  policy < "$WORK/answers.jsonl" > "$WORK/patches.jsonl"
  jq -r '.set.band' "$WORK/patches.jsonl" | sort | uniq -c | sed 's/^ */   /' >&2

  step "5. Write back: coco meta patch, checked against the ticket template's schema"
  apply_patches < "$WORK/patches.jsonl"
  say "   $(wc -l < "$WORK/patches.jsonl" | tr -d ' ') ticket(s) updated (metadata only: no page revisions)"
fi

step "The human queue: only the middle band"
coco query --space "$SPACE" --filter band=review --order-by received-at --desc --limit 12 --json \
  | jqm -r 'include "fmt"; [.items[] | .metadata + {page: (.path | split("/") | last), title}] as $rows
      | "   \(.total) ticket(s) in review\n",
        ($rows | table([["ticket", "page", 6], ["route", "route", 12], ["p", "route-p", 4], ["band", "route-band", 7],
                        ["urgent p", "urgent-p", 8], ["band", "urgent-band", 6], ["from", "title", 18]]) | "   " + .)' >&2

step "From now on these are look-ups, not model calls"
cat >&2 <<HINT
   coco query --space $SPACE --filter band=review                           # the review queue
   coco query --space $SPACE --filter route=boats --filter band=auto        # the boathouse's list
   coco query --space $SPACE --filter urgent=true --filter urgent-band=auto # page someone now
   coco meta history $SPACE/tickets/t-001                                   # who decided what, when
HINT
