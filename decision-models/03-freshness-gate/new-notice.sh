#!/usr/bin/env bash
# News arrives: land one new notice that links to the pool hours page. Run
# freshness.sh again afterwards: only that page is judged again, because only
# its evidence fingerprint changed. Everything else is a cached look-up.
set -euo pipefail
source "$(dirname "$0")/../lib/common.sh"

doc="$(jq -c '.late_notice | {type: "notice", path: "notices/\(.slug)", title, body, metadata}' "$DM_ROOT/data/handbook.json")"
path="$(jq -r .path <<<"$doc")"
if coco page get "$SPACE/$path" --json >/dev/null 2>&1; then
  say "   $path is already there (Coconut keeps shared pages; that is fine, it is news)"
else
  bash "$DM_ROOT/lib/create-one.sh" "$doc"
  say "   created $path, linking to handbook/pool-hours"
fi
# The answer key moves with the world: with the heater works, the page is out of date.
coco meta patch "$SPACE/handbook/pool-hours" --set gold-freshness=outdated --quiet >/dev/null
note "now run ./03-freshness-gate/freshness.sh"
