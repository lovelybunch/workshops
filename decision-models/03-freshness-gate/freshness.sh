#!/usr/bin/env bash
# 03 · Freshness gate: is a handbook page still true, given newer notices and
# incidents that link to it? Only newer evidence counts, a verdict is pinned
# to the page version it judged, and a warning banner is written with
# optimistic concurrency (If-Match), retrying on exit code 6.
#
#   ./03-freshness-gate/freshness.sh            # judge pages with new evidence
#   ./03-freshness-gate/freshness.sh --race     # rehearse a concurrent edit on the first banner
#   ./03-freshness-gate/freshness.sh --all      # ignore cached verdicts
#   ./03-freshness-gate/freshness.sh --check    # look-ups only: which verdicts still apply?
set -euo pipefail
source "$(dirname "$0")/../lib/common.sh"

race=0 all=0 check=0
for arg in "$@"; do
  case "$arg" in --race) race=1 ;; --all) all=1 ;; --check) check=1 ;; *) die "unknown argument: $arg" ;; esac
done

load_spec freshness
note "space $SPACE · spec $SPEC_REF · $THRESHOLDS_REF · provider $DECIDE_PROVIDER"

# gather <paths file>: for each handbook page, its record, its version, and
# the notices that link to it and took effect after it was last reviewed.
gather() {
  coco records list "$SPACE" handbook --limit 500 --json | jq -c '.items[]' > "$WORK/handbook.jsonl"
  coco records list "$SPACE" notice --limit 500 --json | jq -c '.items[]' > "$WORK/notices.jsonl"
  fetch_json page links < "$1" > "$WORK/links.jsonl"
  jq -s -c '
    (.[0] | map({(.path): .}) | add) as $hb | (.[1] | map({(.path): .}) | add // {}) as $nt
    | .[2][] | . as $l | $hb[$l.path] as $p
    | {path: $p.path, version: $p.version, meta: $p.metadata,
       evidence: [ $l.backlinks[] | $nt[.sourcePath] // empty
                   | select(.metadata.effective > $p.metadata["reviewed-on"])
                   | {path, version, title, effective: .metadata.effective} ] | sort_by(.path)}
    | .fingerprint = "v\(.version)|" + ([.evidence[] | "\(.path)@\(.version)"] | join(","))
  ' <(jq -s . "$WORK/handbook.jsonl") <(jq -s . "$WORK/notices.jsonl") <(jq -s . "$WORK/links.jsonl")
}

# ask <gathered.jsonl>: build "page, then newer evidence" inputs and decide.
ask() {
  jq -r '.path, (.evidence[].path)' "$1" | sort -u > "$WORK/read.txt"
  fetch_pages < "$WORK/read.txt" > "$WORK/read.jsonl"
  jqm -c --slurpfile pages <(jq -s . "$WORK/read.jsonl") '
    include "policy";
    ($pages[0] | map({(.path): .}) | add) as $c
    | {id: .path, input: (["=== PAGE ===", ($c[.path].content | unbanner), "=== NEWER EVIDENCE ==="]
        + [.evidence[] | "## \(.title) (effective \(.effective))\n\($c[.path].content)"] | join("\n"))}' "$1" \
    > "$WORK/items.jsonl"
  decide --spec "$SPEC_FILE" --spec-ref "$SPEC_REF" --jsonl < "$WORK/items.jsonl"
}

# verdicts <gathered.jsonl> <answers.jsonl>: policy, as {path, banner, set}.
verdicts() {
  jqm -c --slurpfile T "$THRESHOLDS_FILE" --slurpfile A <(jq -s . "$2") --arg at "$(now_iso)" --arg thr "$THRESHOLDS_REF" '
    include "policy";
    $T[0].freshness as $t | ($A[0] | map({(.id): .}) | add) as $ans
    | $ans[.path] as $r | select($r and ($r.error | not))
    | ($r | answer("staleness")) as $s | ($r | answer("contradiction")) as $c
    | ($s | band($t.staleness)) as $band
    | ($t.staleness.order | index($t.staleness.banner_at)) as $bar
    | {path, version, gold: .meta["gold-freshness"], evidence: .evidence,
       expected: ($s | expected_level($t.staleness.order)),
       banner: ($band == "auto" and ($t.staleness.order | index($s.answer)) >= $bar),
       set: {freshness: $s.answer, "freshness-p": $s.confidence, "freshness-band": $band,
             "contradiction-p": $c.probabilities.yes, "freshness-version": .version,
             "freshness-evidence": .fingerprint,
             "decided-by": "\($r.provider):\($r.model)", "decision-spec": $r.spec,
             thresholds: $thr, "decided-at": $at}}' "$1"
}

if (( check )); then n=0; else
step "1. Gather: handbook pages and the NEWER notices that link to them"
coco records list "$SPACE" handbook --limit 500 --json | jq -r '.items[].path' > "$WORK/all.txt"
gather "$WORK/all.txt" > "$WORK/gathered.jsonl"
jq -r '"   \(.path | split("/") | last | . + (" " * (24 - length)))v\(.version)  \(.evidence | length) newer  "
  + (if (.evidence | length) == 0 then "skip: nothing newer to judge against"
     elif .meta["freshness-evidence"] == .fingerprint then "cached: same page version, same evidence"
     else "judge" end)' "$WORK/gathered.jsonl" >&2
jq -c --argjson all "$all" 'select((.evidence | length) > 0 and ($all == 1 or .meta["freshness-evidence"] != .fingerprint))' \
  "$WORK/gathered.jsonl" > "$WORK/todo.jsonl"
n=$(wc -l < "$WORK/todo.jsonl" | tr -d ' ')
fi

if (( n > 0 )); then
  step "2. Ask: $n page(s), each judged against its newer evidence only"
  ask "$WORK/todo.jsonl" > "$WORK/answers.jsonl"
  verdicts "$WORK/todo.jsonl" "$WORK/answers.jsonl" > "$WORK/verdicts.jsonl"
  jqm -r -s 'include "fmt"; map({page: (.path | split("/") | last), v: "v\(.version)", s: .set.freshness,
      p: .set["freshness-p"], e: .expected, b: .set["freshness-band"], banner: (if .banner then "banner" else "" end),
      g: (.gold // "-"), ok: (if .gold == null then "" elif .gold == .set.freshness then "ok" else "MISS" end)})
    | table([["page", "page", 18], ["ver", "v", 3], ["verdict", "s", 12], ["p", "p", 4], ["E[level]", "e", 8],
             ["band", "b", 6], ["action", "banner", 6], ["gold", "g", 12], ["", "ok", 4]]) | "   " + .' \
    "$WORK/verdicts.jsonl" >&2

  step "3. Banners: versioned writes with If-Match (coco page edit), retried on exit 6"
  : > "$WORK/final.jsonl"
  raced=0
  while IFS= read -r v; do
    path="$(jq -r .path <<<"$v")"
    for attempt in 1 2 3; do
      if [[ "$(jq -r .banner <<<"$v")" != true ]]; then
        printf '%s\n' "$v" >> "$WORK/final.jsonl"; break
      fi
      coco page get "$path" --json | jqm -r 'include "policy"; .content | unbanner' > "$WORK/judged.md"
      export DM_JUDGED="$WORK/judged.md"
      export DM_BANNER="**Freshness check $(today):** newer evidence says this page is **$(jq -r .set.freshness <<<"$v")** (p $(jq -r '.set["freshness-p"]' <<<"$v")). See $(jq -r '[.evidence[] | "[\(.title)](../\(.path | split("/") | .[-2:] | join("/")))"] | join(", ")' <<<"$v"). Check before you rely on it."
      race_path=""; if (( race && ! raced )); then race_path="$path"; raced=1; fi
      set +e
      DM_RACE_PATH="$race_path" EDITOR="$DM_ROOT/lib/banner-editor.sh" coco page edit "$path" --quiet >/dev/null 2>"$WORK/edit.err"
      rc=$?
      set -e
      if (( rc == 0 )); then
        version="$(coco page get "$path" --json | jq -r .version)"
        say "   ${path#"$SPACE/"}: banner written (v$version)"
        # The banner is our own edit: the verdict now applies to the new version.
        jq -c --argjson ver "$version" '.set["freshness-version"] = $ver
          | .set["freshness-evidence"] |= sub("^v[0-9]+"; "v\($ver)")' <<<"$v" >> "$WORK/final.jsonl"
        break
      fi
      # 6 = If-Match failed: someone saved first. 1 = the editor refused because
      # the page moved between judging and reading. Either way: re-gather, re-judge.
      (( rc == 6 || rc == 1 )) || die "coco page edit failed ($rc): $(cat "$WORK/edit.err")"
      warn "${path#"$SPACE/"}: changed under us (exit $rc, attempt $attempt). Re-reading and judging again."
      printf '%s\n' "$path" > "$WORK/one.txt"
      gather "$WORK/one.txt" > "$WORK/one.jsonl"
      ask "$WORK/one.jsonl" > "$WORK/one-answer.jsonl"
      v="$(verdicts "$WORK/one.jsonl" "$WORK/one-answer.jsonl")"
      note "re-judged v$(jq -r .version <<<"$v"): $(jq -r .set.freshness <<<"$v") (p $(jq -r '.set["freshness-p"]' <<<"$v"))$(jq -r 'if .banner then "" else ", no banner needed" end' <<<"$v")"
      (( attempt < 3 )) || die "$path kept changing; giving up for now"
    done
  done < "$WORK/verdicts.jsonl"

  step "4. Record the verdict, pinned to the version it judged (coco meta patch)"
  jq -c '{path, set}' "$WORK/final.jsonl" | apply_patches
  say "   $(wc -l < "$WORK/final.jsonl" | tr -d ' ') page(s) updated"
fi

step "Look-ups, and verdicts that no longer apply"
coco records list "$SPACE" handbook --limit 500 --json | jqm -r 'include "fmt";
  [.items[] | {page: (.path | split("/") | last), v: "v\(.version)", f: (.metadata.freshness // "-"),
     at: (if .metadata["freshness-version"] == null then "" else "v\(.metadata["freshness-version"])" end),
     state: (if .metadata.freshness == null then "never judged"
             elif .metadata["freshness-version"] != .version then "STALE VERDICT: page changed since"
             else "valid" end)}]
  | table([["page", "page", 24], ["now", "v", 4], ["verdict", "f", 12], ["judged", "at", 6], ["", "state", 34]]) | "   " + .' >&2
cat >&2 <<HINT
   coco query --space $SPACE --filter freshness=contradicted
   coco page versions $SPACE/handbook/ferry-schedule
HINT
