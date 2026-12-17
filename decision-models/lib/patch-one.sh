#!/usr/bin/env bash
# One metadata write for apply_patches: $1 is {"path": "...", "set": {...}}.
# Every value is passed as JSON (`key="12"`, `key=0.8`, `key=null` deletes).
set -euo pipefail
[[ -n "${1:-}" ]] || exit 0   # xargs may call us once with nothing
doc="$1"
path="$(jq -r .path <<<"$doc")"
args=()
while IFS= read -r -d '' kv; do args+=(--set "$kv"); done \
  < <(jq -j '.set | to_entries[] | "\(.key)=\(.value | tojson)\u0000"' <<<"$doc")
"$COCO_BIN" meta patch "$path" "${args[@]}" --quiet >/dev/null || { echo "metadata write failed: $path" >&2; exit 1; }
