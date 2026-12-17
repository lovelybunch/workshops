#!/usr/bin/env bash
# 04 · Calibration: do the probabilities mean what they say? Read reviewer
# labels back from Coconut, measure reliability per question (Brier score,
# expected calibration error, a reliability table), and propose new
# thresholds for a target precision. A person decides whether to adopt them.
#
#   ./04-calibration/calibrate.sh                 # tune on the calib split
#   ./04-calibration/calibrate.sh --split test    # check on held-out tickets (do not tune here)
set -euo pipefail
source "$(dirname "$0")/../lib/common.sh"

split=calib
[[ "${1:-}" == --split ]] && split="$2"
bins=5

step "1. Labels: decided tickets a reviewer has checked (split=$split)"
coco_query_all --filter template=ticket --filter review-route:exists --filter "split=$split" > "$WORK/labelled.json"
n=$(jq length "$WORK/labelled.json")
(( n > 0 )) || die "no reviewed tickets in split=$split. Run ./04-calibration/review.sh first."
jq -r 'group_by(.metadata["review-reason"])[] | "   \(length) labelled because of \(.[0].metadata["review-reason"]) (weight \(.[0].metadata["review-weight"] // 1))"' \
  "$WORK/labelled.json" >&2

# Rows for lib/metrics.jq: p = stated probability, y = what happened, w = weight.
jq -c '{
  route:      [.[].metadata | {p: .["route-p"], y: (if .route == .["review-route"] then 1 else 0 end), w: (.["review-weight"] // 1), reason: .["review-reason"]}],
  urgent:     [.[].metadata | {p: .["urgent-p"], y: (if .["review-urgent"] then 1 else 0 end), w: (.["review-weight"] // 1), reason: .["review-reason"]}],
  "urgent-top": [.[].metadata | (.["urgent-p"]) as $p
     | {p: ([$p, 1 - $p] | max), y: (if ($p >= 0.5) == .["review-urgent"] then 1 else 0 end), w: (.["review-weight"] // 1)}]
}' "$WORK/labelled.json" > "$WORK/rows.json"

step "2. Reliability: does p = 0.8 mean right 8 times in 10?"
jqm -r --argjson k "$bins" 'include "metrics"; include "fmt";
  def report($name; $what):
    "\n   \($name): \($what)",
    "   weighted Brier \(brier | f3) · ECE \(ece($k) | f3) · n \(length)"
      + "   (review band only, unweighted: Brier \(map(select(.reason == "band") | .w = 1) | brier | f3)"
      + " · ECE \(map(select(.reason == "band") | .w = 1) | ece($k) | f3))",
    "   p range     n   said  right  observed rate (#), stated (|)",
    (reliability($k)[] | "   \(.lo | f2)-\(.hi | f2)  \(.n | lpad(3))  \(.said | f2)  \(.right | f2)   \(bar(.right; .said))");
  (.route | report("route"; "is the top answer right? (top-label calibration)")),
  (.urgent | report("urgent"; "p(yes) against what reviewers said"))' "$WORK/rows.json" >&2

jqm -r 'include "metrics"; include "fmt";
  def mid: map(select(.p >= 0.6 and .p < 0.8));
  "\n   Same confidence, different meaning. Answers stated with confidence 0.60 to 0.80:",
  "     route   right \(.route | mid | wmean(.y) | pct) of the time (n \(.route | mid | length))",
  "     urgent  right \(.["urgent-top"] | mid | wmean(.y) | pct) of the time (n \(.["urgent-top"] | mid | length))",
  "   The number alone does not say how far to trust it. Calibrate per question."' "$WORK/rows.json" >&2

if [[ "$split" == calib ]]; then
  step "3. Tune: the loosest thresholds that still meet the targets in policy/thresholds.json"
  jqm --slurpfile T "$THRESHOLDS_FILE" 'include "metrics";
    def up: if . == null then null else (.t * 100 | ceil) / 100 end;
    def down: if . == null then null else (.t * 100 | floor) / 100 end;
    $T[0] as $t | $t.tuning as $g
    | {route_auto: (.route | tune_upper($g["triage.route"].precision; $g.min_n) | up),
       urgent_yes: (.urgent | tune_upper($g["triage.urgent"].precision; $g.min_n) | up),
       urgent_no: (.urgent | tune_lower($g["triage.urgent"].max_miss; $g.min_n) | down)} as $new
    | $t
    | .triage.route.auto = ($new.route_auto // .triage.route.auto)
    | .triage.urgent.yes = ($new.urgent_yes // .triage.urgent.yes)
    | .triage.urgent.no = ($new.urgent_no // .triage.urgent.no)' "$WORK/rows.json" > "$WORK/proposed.json"
else
  step "3. Held-out check: the proposed thresholds on tickets they were not tuned on"
  [[ -f "$DM_ROOT/out/thresholds.proposed.json" ]] || die "no out/thresholds.proposed.json yet: run calibrate.sh on calib first"
  cp "$DM_ROOT/out/thresholds.proposed.json" "$WORK/proposed.json"
fi

# What would each set of thresholds have automated on these labelled tickets?
jqm -r --slurpfile old "$THRESHOLDS_FILE" --slurpfile new "$WORK/proposed.json" 'include "metrics"; include "fmt";
  def share($rows; f): ($rows | wsum(.w)) as $tw | ($rows | map(select(f))) as $s
    | "\(($s | wsum(.w)) / $tw | pct) automated, \($s | wmean(.y) | pct) right";
  def line($name; $o; $n; $rows; fo; fn): "   \($name | . + (" " * (7 - length)))\($o) -> \($n)   " +
    "before: \(share($rows; fo))   after: \(share($rows; fn))";
  $old[0].triage as $o | $new[0].triage as $n
  | line("route"; "auto \($o.route.auto)"; "auto \($n.route.auto)"; .route; .p >= $o.route.auto; .p >= $n.route.auto),
    line("urgent"; "yes \($o.urgent.yes)"; "yes \($n.urgent.yes)"; .urgent; .p >= $o.urgent.yes; .p >= $n.urgent.yes),
    line("urgent"; "no \($o.urgent.no)"; "no \($n.urgent.no)";
         (.urgent | map(.y = 1 - .y)); .p <= $o.urgent.no; .p <= $n.urgent.no)' "$WORK/rows.json" >&2
note "\"right\" for urgent no = share of auto-no tickets that really were not urgent"

if [[ "$split" == calib ]]; then
  mkdir -p "$DM_ROOT/out"
  jq . "$WORK/proposed.json" > "$DM_ROOT/out/thresholds.proposed.json"
  say ""
  diff -u "$THRESHOLDS_FILE" "$DM_ROOT/out/thresholds.proposed.json" | sed 's/^/   /' >&2 || true
fi

step "4. Record the calibration in Coconut (one page; its versions are the history)"
report_path="$SPACE/calibration/triage-$split"
{
  printf '# Triage calibration (%s split)\n\n' "$split"
  printf 'Measured %s on %s reviewed tickets. Spec `%s`, thresholds `%s`.\n\n' "$(now_iso)" "$n" \
    "$(jq -r '.[0].metadata["decision-spec"]' "$WORK/labelled.json")" "$THRESHOLDS_REF"
  jqm -r --argjson k "$bins" 'include "metrics"; include "fmt";
    "| Question | Brier | ECE | n |", "| --- | --- | --- | --- |",
    "| route (top label) | \(.route | brier | f3) | \(.route | ece($k) | f3) | \(.route | length) |",
    "| urgent (p yes) | \(.urgent | brier | f3) | \(.urgent | ece($k) | f3) | \(.urgent | length) |",
    "", "## Reliability", "",
    "| Question | p range | n | said | right |", "| --- | --- | --- | --- | --- |",
    ((["route", "urgent"][]) as $q | .[$q] | reliability($k)[]
      | "| \($q) | \(.lo | f2) to \(.hi | f2) | \(.n) | \(.said | f2) | \(.right | f2) |")' "$WORK/rows.json"
  printf '\n## Proposed thresholds\n\nNot applied. A person copies `out/thresholds.proposed.json` over `policy/thresholds.json` after reading this page.\n\n```json\n%s\n```\n' \
    "$(jq -c .triage "$WORK/proposed.json")"
} > "$WORK/report.md"
meta=(--metadata "calibrated-at=\"$(now_iso)\"" --metadata "split=\"$split\"" --metadata "labels=$n"
      --metadata "brier-route=$(jqm 'include "metrics"; .route | brier * 1000 | round / 1000' "$WORK/rows.json")"
      --metadata "brier-urgent=$(jqm 'include "metrics"; .urgent | brier * 1000 | round / 1000' "$WORK/rows.json")"
      --metadata "proposed=$(jq -c .triage "$WORK/proposed.json")")
coco page put "$report_path" --title "Triage calibration ($split)" -f "$WORK/report.md" "${meta[@]}" \
  --note "calibrate.sh on $n labels" --quiet >/dev/null
say "   $report_path is now v$(coco page get "$report_path" --json | jq -r .version)"
cat >&2 <<HINT

   Adopt (after reading the diff):  cp out/thresholds.proposed.json policy/thresholds.json
   Re-band without a model call:    ./01-triage/triage.sh --reband
   Check on held-out tickets:       ./04-calibration/calibrate.sh --split test
HINT
