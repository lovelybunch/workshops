#!/usr/bin/env bash
# 05 · Ensemble, abstention and cost: is the decision model worth it?
#
# Four ways to route the same held-out tickets:
#   decision model  the stored answers from exercise 01 (no new calls)
#   LLM judge       one label plus a verbal confidence (JUDGE_PROVIDER: mock or claude)
#   keyword rule    the option keywords from the spec, first hit wins, in jq
#   agree           automate only when the decision model is confident AND the keyword rule agrees
#
# Thresholds are tuned on the calib split and scored on the test split. The
# verdict weighs model cost, reviewer time and the cost of a wrong automatic
# action (policy/costs.json: illustrative numbers, replace them with yours).
#
#   ./05-ensemble-cost/compare.sh
set -euo pipefail
source "$(dirname "$0")/../lib/common.sh"

export JUDGE_PROVIDER="${JUDGE_PROVIDER:-mock}"
COSTS="$DM_ROOT/policy/costs.json"
load_spec triage
note "space $SPACE · spec $SPEC_REF · decision model $DECIDE_PROVIDER · judge $JUDGE_PROVIDER"

step "1. The held-out tickets and their stored decisions"
coco_query_all --filter template=ticket --filter gold-route:exists --filter route:exists > "$WORK/tickets.json"
n=$(jq length "$WORK/tickets.json")
(( n > 0 )) || die "no decided tickets with gold labels. Run ./01-triage/triage.sh first."
say "   $n tickets ($(jq -r 'group_by(.metadata.split) | map("\(length) \(.[0].metadata.split)") | join(", ")' "$WORK/tickets.json"))"

step "2. The LLM judge, for tickets it has not judged yet (reason once)"
jq -r '.[] | select(.metadata["judge-route"] == null) | .path' "$WORK/tickets.json" > "$WORK/judge-todo.txt"
j=$(wc -l < "$WORK/judge-todo.txt" | tr -d ' ')
if (( j > 0 )); then
  fetch_pages < "$WORK/judge-todo.txt" | jq -c '{id: .path, input: "Subject: \(.title)\n\n\(.content)"}' > "$WORK/judge-items.jsonl"
  decide --provider "$JUDGE_PROVIDER" --judge --spec "$SPEC_FILE" --spec-ref "$SPEC_REF" --jsonl \
    < "$WORK/judge-items.jsonl" > "$WORK/judge.jsonl"
  jqm -c 'include "policy"; select(.error | not) | answer("route") as $r | answer("urgent") as $u
    | {path: .id, set: {"judge-route": $r.answer, "judge-route-p": $r.confidence,
        "judge-urgent": ($u.answer == "yes"), "judge-urgent-p": $u.confidence}}' "$WORK/judge.jsonl" | apply_patches
  say "   judged $j ticket(s) with $JUDGE_PROVIDER"
else
  say "   every ticket already has a judge answer"
fi

step "3. The keyword rule, in jq (free, instant, and honest about what it cannot see)"
jq -r '.[].path' "$WORK/tickets.json" | fetch_pages > "$WORK/pages.jsonl"
jq -c --slurpfile spec "$SPEC_FILE" '
  ($spec[0].questions[] | select(.name == "route")) as $route
  | ($spec[0].questions[] | select(.name == "urgent")) as $urgent
  | (" " + ("\(.title) \(.content)" | ascii_downcase | gsub("[^a-z0-9'"'"' -]+"; " ")) + " ") as $t
  | def hit($ks): any($ks[]; . as $k | $t | contains(" \($k) "));
  {path, set: {"keyword-route": (first($route.options[] | select(.keywords and hit(.keywords)) | .value) // $route.options[-1].value),
               "keyword-urgent": hit($urgent.keywords)}}' "$WORK/pages.jsonl" > "$WORK/keyword.jsonl"
apply_patches < "$WORK/keyword.jsonl"
say "   $(wc -l < "$WORK/keyword.jsonl" | tr -d ' ') ticket(s) labelled by the keyword rule"

step "4. Score: tune each method's threshold on calib, measure on test"
coco_query_all --filter template=ticket --filter gold-route:exists --filter route:exists > "$WORK/tickets.json"
jq -c --slurpfile pages <(jq -s 'map({(.path): (.title + " " + .content | length)}) | add' "$WORK/pages.jsonl") '
  map(.metadata as $m | {split: $m.split, chars: $pages[0][.path],
    rows: {
      "decision model": {p: $m["route-p"], y: (if $m.route == $m["gold-route"] then 1 else 0 end)},
      "LLM judge":      {p: ($m["judge-route-p"] // 0), y: (if $m["judge-route"] == $m["gold-route"] then 1 else 0 end)},
      "keyword rule":   {p: (if $m["keyword-route"] == "other" then 0 else 1 end), y: (if $m["keyword-route"] == $m["gold-route"] then 1 else 0 end)},
      "agree":          {p: (if $m["keyword-route"] == $m.route then $m["route-p"] else 0 end), y: (if $m.route == $m["gold-route"] then 1 else 0 end)}},
    urgent: {gold: $m["gold-urgent"], dm: ($m["urgent-p"] >= 0.5), judge: $m["judge-urgent"], keyword: $m["keyword-urgent"]}})' \
  "$WORK/tickets.json" > "$WORK/scored.json"

instructions_chars=$(jq '(.instructions | length) + ([.questions[] | {name, type, prompt, options: [.options[]? | {value, description}]}] | tojson | length)' "$SPEC_FILE")
jqm -c --slurpfile C "$COSTS" --argjson extra "$instructions_chars" \
     --arg dm "$DECIDE_PROVIDER" --arg judge "$JUDGE_PROVIDER" '
  include "metrics";
  $C[0] as $c
  | def price($key; $in; $out): ($c.models[$key] // {per_million_input: 0, per_million_output: 0})
      | ($in * .per_million_input + $out * .per_million_output) / 1e6;
  # Model ids for the price table: what the stored decisions and this run used.
  ({"mock": "mock-decider-1", "openai": "gpt-6-luna", "gemini": "gemini-decision-2", "claude": "claude-haiku-5-5"}[$dm]) as $dm_model
  | ({"mock": "mock-judge-1", "claude": "claude-sonnet-5-5"}[$judge]) as $judge_model
  | ((map(.chars) | add / length + $extra) / 4) as $tokens_in
  | {"decision model": price("\($dm):\($dm_model)"; $tokens_in; 24),
     "LLM judge": price("\($judge):\($judge_model)"; $tokens_in; $c.judge_output_tokens),
     "keyword rule": 0,
     "agree": price("\($dm):\($dm_model)"; $tokens_in; 24)} as $model_cost
  | . as $all
  | [ ["decision model", "LLM judge", "keyword rule", "agree"][] as $m
      | ($all | map(select(.split == "calib") | .rows[$m] + {w: 1})) as $cal
      | ($all | map(select(.split == "test") | .rows[$m] + {w: 1})) as $test
      | ($cal | tune_upper(0.95; 8)) as $tuned
      | ($tuned.t // 1.01) as $t
      | ($test | at_or_above($t; ($test | length))) as $at
      | {method: $m, accuracy: ($test | wmean(.y)), threshold: $tuned.t,
         coverage: $at.coverage, precision: $at.precision,
         brier: (if $m == "keyword rule" then null else ($test | brier) end),
         model: ($model_cost[$m] * 1000),
         reviews: ((1 - $at.coverage) * 1000 * $c.review_minutes / 60 * $c.reviewer_cost_per_hour),
         mistakes: ($at.coverage * (1 - ($at.precision // 1)) * 1000 * $c.cost_per_wrong_auto_action)}
      | .total = (.model + .reviews + .mistakes) ]' "$WORK/scored.json" > "$WORK/scorecard.json"

jqm -r 'include "fmt";
  "   Route, on the test split. Threshold tuned on calib for 95% precision; costs per 1,000 tickets.\n",
  (map(. + {acc: (.accuracy | pct), thr: (.threshold | f2), cov: (.coverage | pct), prec: (.precision | pct),
            b: (.brier | f3), mc: "\(.model | f2)", rc: "\(.reviews | f2)", ec: "\(.mistakes | f2)", tc: "\(.total | f2)"})
   | table([["method", "method", 14], ["accuracy", "acc", 8], ["threshold", "thr", 9], ["auto", "cov", 5],
            ["precision", "prec", 9], ["Brier", "b", 5], ["model", "mc", 7], ["reviews", "rc", 7],
            ["mistakes", "ec", 8], ["total", "tc", 7]]) | "   " + .)' "$WORK/scorecard.json" >&2

jq -r '[.[] | select(.split == "test") | .urgent] as $u
  | ($u | map(select(.gold)) | length) as $pos
  | "\n   Urgent, on the test split (\($pos) truly urgent of \($u | length)):",
    (["dm", "judge", "keyword"][] as $k
     | "   \({"dm": "decision model", "judge": "LLM judge", "keyword": "keyword rule"}[$k] | . + (" " * (15 - length)))"
       + "right \($u | map(select(.[$k] == .gold)) | length)/\($u | length), "
       + "missed urgent \($u | map(select(.gold and (.[$k] | not))) | length), "
       + "false alarms \($u | map(select((.gold | not) and .[$k])) | length)")' "$WORK/scored.json" >&2

step "5. Verdict (rules in code, numbers from policy/costs.json)"
verdict="$(jq -r '
  (min_by(.total)) as $best | (map({(.method): .}) | add) as $m
  | ($m["keyword rule"].total - $m["decision model"].total) as $saving
  | if $best.method == "keyword rule" then
      "The keyword rule is cheapest here. Do not pay for a model on this question yet."
    elif $saving <= 0 then
      "\($best.method) wins overall, but the decision model alone does not beat the keyword rule."
    else
      "\($best.method) is cheapest: \($best.total | . * 100 | round / 100) per 1,000 tickets. The decision model saves \($saving | . * 100 | round / 100) per 1,000 over the keyword rule, mostly in reviewer time."
    end' "$WORK/scorecard.json")"
say "   $verdict"
urgent_verdict="$(jq -r '[.[] | select(.split == "test") | .urgent] as $u
  | def right($k): $u | map(select(.[$k] == .gold)) | length;
  if right("keyword") >= right("dm")
  then "Urgent: the keyword rule is as good as the decision model on this set. Drop the question, or keep it only as a second opinion."
  else "Urgent: the decision model beats the keyword rule (\(right("dm")) vs \(right("keyword")) right)." end' "$WORK/scored.json")"
say "   $urgent_verdict"
note "mock numbers rehearse the method; they say nothing about real models. Run with real providers and your own costs."

step "6. Scorecard page in Coconut"
page="$SPACE/scorecards/triage-$DECIDE_PROVIDER-vs-$JUDGE_PROVIDER"
{
  printf '# Triage scorecard: %s vs %s\n\n' "$DECIDE_PROVIDER" "$JUDGE_PROVIDER"
  printf 'Scored %s on the test split; thresholds tuned on calib for 95%% precision. Spec `%s`. Costs per 1,000 tickets from `policy/costs.json` (illustrative).\n\n' "$(now_iso)" "$SPEC_REF"
  jqm -r 'include "fmt"; "| Method | Accuracy | Auto | Precision | Brier | Model | Reviews | Mistakes | Total |",
    "| --- | --- | --- | --- | --- | --- | --- | --- | --- |",
    (.[] | "| \(.method) | \(.accuracy | pct) | \(.coverage | pct) | \(.precision | pct) | \(.brier | f3) | \(.model | f2) | \(.reviews | f2) | \(.mistakes | f2) | \(.total | f2) |")' \
    "$WORK/scorecard.json"
  printf '\n**Verdict:** %s\n\n%s\n' "$verdict" "$urgent_verdict"
} > "$WORK/scorecard.md"
coco page put "$page" --title "Triage scorecard ($DECIDE_PROVIDER vs $JUDGE_PROVIDER)" -f "$WORK/scorecard.md" \
  --metadata "winner=\"$(jq -r 'min_by(.total).method' "$WORK/scorecard.json")\"" \
  --metadata "scored-at=\"$(now_iso)\"" --note "compare.sh" --quiet >/dev/null
say "   $page is now v$(coco page get "$page" --json | jq -r .version)"
