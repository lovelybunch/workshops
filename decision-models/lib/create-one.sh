#!/usr/bin/env bash
# One typed record for the seed: $1 is {"type", "path", "title", "body", "metadata"}.
# `coco records create` validates the metadata against the template's schema.
set -euo pipefail
[[ -n "${1:-}" ]] || exit 0   # xargs may call us once with nothing
doc="$1"
args=()
while IFS= read -r -d '' kv; do args+=(--metadata "$kv"); done \
  < <(jq -j '.metadata | to_entries[] | "\(.key)=\(.value | tojson)\u0000"' <<<"$doc")
jq -r .body <<<"$doc" | "$COCO_BIN" records create "$SPACE" "$(jq -r .type <<<"$doc")" "$(jq -r .path <<<"$doc")" \
  --title "$(jq -r .title <<<"$doc")" -f - "${args[@]}" --note "Seeded by decision-models" --quiet >/dev/null \
  || { echo "create failed: $(jq -r .path <<<"$doc")" >&2; exit 1; }
