#!/usr/bin/env bash
# 02 · Decision-log hygiene: one request, many yes/no questions. The whole
# decision log is the shared evidence; every question names one decision. The
# answers are combined into a status by explicit rules in code, and written
# back to each decision record.
#
#   ./02-decision-hygiene/hygiene.sh          # check decisions whose evidence changed
#   ./02-decision-hygiene/hygiene.sh --all    # check every decision again
set -euo pipefail
source "$(dirname "$0")/../lib/common.sh"

all=0
[[ "${1:-}" == --all ]] && all=1

load_spec hygiene
note "space $SPACE · spec $SPEC_REF · $THRESHOLDS_REF · provider $DECIDE_PROVIDER"

step "1. The log: decision records, their text and their links"
coco records list "$SPACE" decision --limit 500 --json | jq -c '.items[]' > "$WORK/records.jsonl"
jq -r .path "$WORK/records.jsonl" > "$WORK/paths.txt"
fetch_json page get < "$WORK/paths.txt" > "$WORK/pages.jsonl"
fetch_json page links < "$WORK/paths.txt" > "$WORK/links.jsonl"
say "   $(wc -l < "$WORK/paths.txt" | tr -d ' ') decisions, $(jq -s 'map(.backlinks | length) | add' "$WORK/links.jsonl") backlinks"

# Unlinked mentions, from full-text search. Weaker than a link (tokens are
# OR-ed, no stemming), so they are listed as titles only.
while read -r path; do
  title="$(jq -r --arg p "$path" 'select(.path == $p) | .title' "$WORK/pages.jsonl")"
  coco search "$title" --space "$SPACE" --limit 5 --json \
    | jq -c --arg p "$path" '{path: $p, mentions: [.items[] | select(.path != $p and (.path | test("/(notices|handbook)/"))) | .title]}'
done < "$WORK/paths.txt" > "$WORK/mentions.jsonl"

# One object per decision with everything the rules and the prompt need.
jq -s -c --arg space "$SPACE/" '
  (.[0] | map({(.path): .}) | add) as $rec
  | (.[1] | map({(.path): .}) | add) as $page
  | (.[2] | map({(.path): .}) | add) as $links
  | (.[3] | map({(.path): .mentions}) | add) as $mentions
  | [ $rec | keys[] as $p
      | ($p | ltrimstr($space) | ltrimstr("decisions/")) as $slug
      | {path: $p, slug: $slug, title: $page[$p].title, content: $page[$p].content,
         meta: $rec[$p].metadata, updatedAt: $rec[$p].updatedAt,
         mentions: ($mentions[$p] // []),
         # Backlinks from other decisions decided later: the only links that can supersede.
         newer: [ $links[$p].backlinks[] | .sourcePath as $s | select($rec[$s])
                  | select($rec[$s].metadata["decided-on"] > $rec[$p].metadata["decided-on"])
                  | {path: $s, title: .sourceTitle, updatedAt: .sourceUpdatedAt,
                     line: ([$page[$s].content | split("\n")[] | select(contains("(./\($slug))"))] | first // "")} ]} ]
' <(jq -s . "$WORK/records.jsonl") <(jq -s . "$WORK/pages.jsonl") <(jq -s . "$WORK/links.jsonl") <(jq -s . "$WORK/mentions.jsonl") \
  > "$WORK/log.json"

step "2. What to ask about: decisions whose evidence changed since their last check"
jq -c --argjson all "$all" '.[] | .meta["decided-at"] as $at | select(
    $all == 1 or $at == null
    or .updatedAt > $at
    or any(.newer[]; .updatedAt > $at))' "$WORK/log.json" > "$WORK/todo.jsonl"
n=$(wc -l < "$WORK/todo.jsonl" | tr -d ' ')
say "   $n of $(jq length "$WORK/log.json") decision(s) to check"

if (( n > 0 )); then
  # The shared input: the WHOLE log, one section per decision, so a question
  # about one decision can see the others.
  jq -r --arg today "$(today)" '
    "# Coconut Cove decision log (\(length) decisions, as of \($today))\n",
    (.[] | "### [\(.slug)] \(.title)",
       "status: \(.meta.status) · area: \(.meta.area // "-") · owner: \(.meta.owner // "(none recorded)") · decided-on: \(.meta["decided-on"])",
       (.newer[] | "Linked from a later decision, \"\(.title)\": \(.line)"),
       (if (.mentions | length) > 0 then "Mentioned (not linked) in: \(.mentions | join("; "))" else empty end),
       "", .content, "")' "$WORK/log.json" > "$WORK/input.md"

  # Expand the question templates: one copy per decision. owner-named is only
  # asked where the record has no owner: never ask a model what you can look up.
  jq -c --slurpfile spec "$SPEC_FILE" -s '
    $spec[0] as $s
    | $s + {questions: [ .[] as $d | $s.questions[]
        | select(.name != "owner-named" or ($d.meta.owner == null))
        | . + {name: "\($d.slug).\(.name)", subject: $d.slug,
               prompt: (.prompt | gsub("\\{\\{title\\}\\}"; $d.title) | gsub("\\{\\{slug\\}\\}"; $d.slug))} ]}
  ' "$WORK/todo.jsonl" > "$WORK/spec.json"
  q=$(jq '.questions | length' "$WORK/spec.json")

  step "3. Ask: ONE request, $q questions, $(wc -c < "$WORK/input.md" | tr -d ' ') characters of shared evidence"
  jq -n -c --rawfile input "$WORK/input.md" '{id: "decision-log", input: $input}' \
    | decide --spec "$WORK/spec.json" --spec-ref "$SPEC_REF" --jsonl > "$WORK/answer.json"
  jq -e '.error | not' "$WORK/answer.json" >/dev/null || die "the request failed: $(jq -r .error "$WORK/answer.json")"

  step "4. Rules: probabilities to a status, in this order (see README)"
  jqm -c --slurpfile T "$THRESHOLDS_FILE" --slurpfile A "$WORK/answer.json" \
       --arg at "$(now_iso)" --arg thr "$THRESHOLDS_REF" -s '
    include "policy";
    $T[0].hygiene as $t | $A[0] as $res
    | .[] as $d
    | ($res.answers | map(select(.name | startswith("\($d.slug)."))) | map({key: (.name | sub("^[^.]+\\."; "")), value: .}) | from_entries) as $a
    | ($a | map_values(.probabilities.yes)) as $p
    | ($a | to_entries | map(.value | band($t[.name | sub("^[^.]+\\."; "")]))) as $bands
    | (if   $p.superseded >= $t.superseded.yes and ($d.newer | length) > 0 then "superseded"
       elif $p.superseded >= $t.superseded.yes                              then "review"   # claims a replacement nobody links to
       elif $p.blocked >= $t.blocked.yes                                    then "blocked"
       elif $p.relevant <= $t.relevant.no                                   then "stale"
       elif $d.meta.owner == null and $p["owner-named"] <= $t["owner-named"].no then "needs-owner"
       elif ($bands | worst_band) != "auto"                                 then "review"
       else "healthy" end) as $status
    | {path: $d.path, gold: $d.meta["gold-hygiene"], set: {
        hygiene: $status, "hygiene-band": (if $status == "review" then "review" else "auto" end),
        "p-relevant": $p.relevant, "p-superseded": $p.superseded, "p-blocked": $p.blocked,
        "p-owner-named": $p["owner-named"],
        "superseded-by": (if $status == "superseded" then $d.newer[0].path else null end),
        "decided-by": "\($res.provider):\($res.model)", "decision-spec": $res.spec,
        thresholds: $thr, "decided-at": $at}}' "$WORK/todo.jsonl" > "$WORK/verdicts.jsonl"

  jqm -r 'include "fmt"; [.[] | {d: (.path | split("/") | last), s: .set.hygiene, g: (.gold // "-"),
      rel: .set["p-relevant"], sup: .set["p-superseded"], blk: .set["p-blocked"], own: .set["p-owner-named"],
      ok: (if .gold == null then "" elif .gold == .set.hygiene then "ok" else "MISS" end)}]
    | table([["decision", "d", 28], ["verdict", "s", 11], ["relevant", "rel", 8], ["superseded", "sup", 10],
             ["blocked", "blk", 7], ["owner?", "own", 6], ["gold", "g", 11], ["", "ok", 4]]) | "   " + .' -s "$WORK/verdicts.jsonl" >&2
  say "   $(jq -s 'map(select(.gold != null and .gold == .set.hygiene)) | length' "$WORK/verdicts.jsonl") of $n match the gold labels"

  step "5. Write back to each decision record"
  jq -c 'del(.gold)' "$WORK/verdicts.jsonl" | apply_patches
  say "   $n decision(s) updated"
fi

step "Look-ups"
for status in superseded blocked stale needs-owner review; do
  coco query --space "$SPACE" --filter template=decision --filter "hygiene=$status" --json \
    | jq -r --arg s "$status" '"   \($s | . + (" " * (12 - length)))\(.total)  \([.items[].path | split("/") | last] | join(", "))"'
done >&2
note "coco query --space $SPACE --filter hygiene=blocked    # ask the owners what they are waiting on"
