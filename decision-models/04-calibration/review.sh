#!/usr/bin/env bash
# Rehearse the review queue: label decided tickets the way reviewers would.
#
# Reviewers see every ticket in the review and abstain bands. That sample is
# biased (it is exactly where the model was unsure), so they also audit a
# random share of the auto band. Labels land as metadata next to the decision.
# In the rehearsal the "reviewer" copies the held-out gold label; inbox
# tickets have none and are left for real people.
#
#   ./04-calibration/review.sh                # audit 25% of the auto band
#   ./04-calibration/review.sh --audit 0.5
set -euo pipefail
source "$(dirname "$0")/../lib/common.sh"

audit=0.25
[[ "${1:-}" == --audit ]] && audit="$2"

step "Tickets with a decision, a gold label and no review yet"
coco_query_all --filter template=ticket --filter route:exists --filter gold-route:exists --filter review-route:missing \
  > "$WORK/todo.json"
say "   $(jq length "$WORK/todo.json") ticket(s)"

# The audit draw is a hash of the path, so a re-run picks the same tickets.
jqm -c --argjson audit "$audit" --arg at "$(now_iso)" '
  include "policy";
  .[] | .metadata as $m
  | (if $m.band != "auto" then "band" elif (.path | hash100) < ($audit * 100) then "audit" else null end) as $why
  | select($why)
  | {path, set: {"review-route": $m["gold-route"], "review-urgent": $m["gold-urgent"],
                 "review-reason": $why,
                 # Inverse inclusion probability: one audited auto ticket speaks for 1/audit of them.
                 "review-weight": (if $why == "audit" then (1 / $audit) else 1 end),
                 "reviewed-by": "rehearsal:gold-label", "reviewed-at": $at}}' \
  "$WORK/todo.json" > "$WORK/labels.jsonl"
jq -r '.set["review-reason"]' "$WORK/labels.jsonl" | sort | uniq -c | sed 's/^ */   /' >&2

step "Write the labels (coco meta patch)"
apply_patches < "$WORK/labels.jsonl"
say "   $(wc -l < "$WORK/labels.jsonl" | tr -d ' ') label(s) written; the audit rate was $audit"
note "next: ./04-calibration/calibrate.sh"
