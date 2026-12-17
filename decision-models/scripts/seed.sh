#!/usr/bin/env bash
# Land the Coconut Cove evidence in your space: four record types, three
# question specs, 150 tickets (120 with gold labels), a 14-entry decision log,
# 7 handbook pages and 6 notices that link to them.
#
#   ./scripts/seed.sh            # create what is missing; never overwrites
#   ./scripts/seed.sh --reset    # also clear every decision, review and banner
#
# Safe to re-run: templates and specs are written only when they differ, and
# records that already exist are skipped (decisions on them survive).
set -euo pipefail
source "$(dirname "$0")/../lib/common.sh"

reset=0
[[ "${1:-}" == --reset ]] && reset=1

coco spaces list --json | jq -e --arg s "$SPACE" 'any(.items[]?; .slug == $s)' >/dev/null \
  || die "Space \"$SPACE\" not found for this key. Create it in Coconut, or set COCO_SPACE."

# Write a page only if its title, frontmatter or content differs, so a re-run
# adds no revisions. Templates are ordinary pages under templates/.
put_if_changed() { # <path> <desired {title, frontmatter, content}>
  local path="$1" desired="$2" current
  current="$(coco page get "$SPACE/$path" --json 2>/dev/null || echo null)"
  if jq -e -n --argjson a "$current" --argjson b "$desired" '
      def norm: {title, frontmatter: (.frontmatter // {}), content: (.content // "" | sub("\\s+$"; ""))};
      $a != null and ($a | norm) == ($b | norm)' >/dev/null; then
    note "unchanged  $path"
    return
  fi
  jq -r .content <<<"$desired" | coco page put "$SPACE/$path" --title "$(jq -r .title <<<"$desired")" \
    --frontmatter "$(jq -c '.frontmatter // {}' <<<"$desired")" -f - --note "Seeded by decision-models" --quiet >/dev/null
  say "   wrote      $path"
}

step "Record types (templates/)"
for file in "$DM_ROOT"/templates/*.json; do
  put_if_changed "templates/$(jq -r .name "$file")" "$(jq -c '{title, frontmatter, content}' "$file")"
done

step "Question specs (specs/*.json, versioned JSON pages)"
for file in "$DM_ROOT"/specs/*.json; do
  path="specs/$(basename "$file")"
  if coco page get "$SPACE/$path" 2>/dev/null | jq -e --slurpfile want "$file" '. == $want[0]' >/dev/null; then
    note "unchanged  $path"
  else
    coco page put "$SPACE/$path" -f "$file" --note "Published from the repo by seed.sh" --quiet >/dev/null
    say "   wrote      $path (now v$(coco page get "$SPACE/$path" --json | jq -r .version))"
  fi
done

step "Records"
# Everything the space should hold, as one list of {type, path, title, body, metadata}.
jq -c -n \
  --slurpfile tickets "$DM_ROOT/data/tickets.json" \
  --slurpfile decisions "$DM_ROOT/data/decisions.json" \
  --slurpfile handbook "$DM_ROOT/data/handbook.json" '
  ($handbook[0].pages[] | {type: "handbook", path: "handbook/\(.slug)", title, body, metadata}),
  ($handbook[0].notices[] | {type: "notice", path: "notices/\(.slug)", title, body, metadata}),
  ($decisions[0][] | {type: "decision", path: "decisions/\(.slug)", title, body, metadata}),
  ($tickets[0][] | {type: "ticket", path: "tickets/\(.slug)", title, body,
     metadata: (del(.slug, .title, .body))})' > "$WORK/wanted.jsonl"

existing="$(for type in handbook notice decision ticket; do coco records list "$SPACE" "$type" --limit 500 --json; done \
  | jq -s -c --arg s "$SPACE/" '[.[].items[].path | ltrimstr($s)]')"
jq -c --argjson have "$existing" 'select(.path as $p | $have | index($p) | not)' "$WORK/wanted.jsonl" > "$WORK/missing.jsonl"
total=$(wc -l < "$WORK/wanted.jsonl" | tr -d ' '); missing=$(wc -l < "$WORK/missing.jsonl" | tr -d ' ')
note "$total records wanted, $((total - missing)) already there, creating $missing"

# Handbook pages first, so the notices' links land on pages that exist; then
# decisions in file order (a superseding decision links to the older one).
for type in handbook notice decision ticket; do
  jq -c --arg t "$type" 'select(.type == $t)' "$WORK/missing.jsonl" > "$WORK/batch.jsonl"
  [[ -s "$WORK/batch.jsonl" ]] || continue
  parallel="$DM_PARALLEL"; [[ "$type" == decision ]] && parallel=1
  tr '\n' '\0' < "$WORK/batch.jsonl" | DM_PARALLEL="$parallel" xargs -0 -n1 -P "$parallel" bash "$DM_ROOT/lib/create-one.sh"
  say "   created    $(wc -l < "$WORK/batch.jsonl" | tr -d ' ') $type record(s)"
done

if (( reset )); then
  step "Reset: clear decisions, reviews and banners"
  keys='["route","route-p","route-band","urgent","urgent-p","urgent-band","band","route-probs",
         "decided-by","decision-spec","thresholds","decided-at",
         "review-route","review-urgent","review-reason","review-weight","reviewed-by","reviewed-at",
         "judge-route","judge-route-p","judge-urgent","judge-urgent-p","keyword-route","keyword-urgent",
         "hygiene","hygiene-band","p-relevant","p-superseded","p-blocked","p-owner-named","superseded-by",
         "freshness","freshness-p","freshness-band","contradiction-p","freshness-version","freshness-evidence"]'
  for type in ticket decision handbook; do
    coco records list "$SPACE" "$type" --limit 500 --json \
      | jq -c --argjson keys "$keys" '.items[] | {path, set: ([.metadata | keys[] | select(IN($keys[]))] | map({(.): null}) | add)} | select(.set)'
  done | apply_patches
  # Handbook bodies go back to their seeded text. `coco page restore` promotes
  # version 1 to latest as a new revision, so the history keeps the banner.
  jq -r '.pages[] | "handbook/\(.slug)"' "$DM_ROOT/data/handbook.json" | while read -r path; do
    want="$(jq -r --arg p "$path" '.pages[] | select("handbook/\(.slug)" == $p) | .body' "$DM_ROOT/data/handbook.json")"
    have="$(coco page get "$SPACE/$path" --json | jq -r .content)"
    if [[ "${have%$'\n'}" != "${want%$'\n'}" ]]; then
      coco page restore "$SPACE/$path" 1 --quiet >/dev/null && say "   restored   $path to its seeded text"
    fi
  done
  note "decision keys cleared (gold labels kept)"
fi

step "Done"
for type in ticket decision handbook notice; do
  coco records list "$SPACE" "$type" --limit 500 --json | jq -r --arg t "$type" '"   \(.items | length) \($t) records"'
done >&2
note "Next: ./01-triage/triage.sh"
