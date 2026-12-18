#!/usr/bin/env bash
# An "editor" for `coco page edit`: instead of a person typing, it places the
# freshness banner. coco has already read the page and pinned its version; on
# save it sends If-Match, so a concurrent edit fails with exit code 6.
#
#   EDITOR="lib/banner-editor.sh" coco page edit <space>/<path>
#
# Environment:
#   DM_BANNER       the banner text (markdown, one paragraph)
#   DM_JUDGED       file holding the page body that was judged; if the body
#                   coco handed us differs, the verdict is about another
#                   version, so refuse (exit 3) rather than stamp it
#   DM_RACE_PATH    rehearsal only: before saving, play a crew member who
#                   fixes this page at the same moment (see --race)
set -euo pipefail
file="$1"

# coco hands us "---\ntitle: ...\n---\n\n<body>". Split it.
front="$(awk 'NR == 1 && $0 == "---" {f = 1; print; next} f {print} f && $0 == "---" {exit}' "$file")"
body="$(awk 'NR == 1 && $0 == "---" {f = 1; next} f && $0 == "---" {f = 0; started = 1; next} !f {print}' "$file")"
# Remove any banner from an earlier run, then compare with what was judged.
clean="$(printf '%s\n' "$body" | awk '/<!-- freshness-banner -->/ {skip = 1} !skip {print} /<!-- \/freshness-banner -->/ {skip = 0}' \
  | sed -e '/./,$!d')"
if [[ -n "${DM_JUDGED:-}" ]] && [[ "$(sed -e '/./,$!d' "$DM_JUDGED")" != "$clean" ]]; then
  echo "banner-editor: the page is not the version that was judged" >&2
  exit 3
fi

if [[ -n "${DM_RACE_PATH:-}" ]]; then
  printf '%s\n' "$clean" \
    | jq -Rrs --slurpfile d "$DM_ROOT/data/handbook.json" 'reduce $d[0].race_fix.edits[] as $e (.; split($e[0]) | join($e[1]))' \
    | "$COCO_BIN" page put "$DM_RACE_PATH" -f - --note "Fixed by $(jq -r .race_fix.by "$DM_ROOT/data/handbook.json")" --quiet >/dev/null
  echo "banner-editor: (rehearsal) someone else just saved $DM_RACE_PATH" >&2
fi

{
  [[ -n "$front" ]] && printf '%s\n\n' "$front"
  printf '<!-- freshness-banner -->\n> %s\n<!-- /freshness-banner -->\n\n' "$DM_BANNER"
  printf '%s\n' "$clean"
} > "$file"
