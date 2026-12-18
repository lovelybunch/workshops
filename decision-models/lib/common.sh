# Sourced by every script in this workshop. Callers set `set -euo pipefail`.
# Needs bash 4+, jq 1.6+, Node 22+ and the coco CLI from `npm install`.

DM_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
export DM_ROOT

# .env fills in what the shell has not set: `COCO_SPACE=x ./01-triage/triage.sh` still wins.
if [[ -f "$DM_ROOT/.env" ]]; then
  while IFS='=' read -r key value; do
    [[ -z "$key" || "$key" == \#* ]] && continue
    [[ -n "${!key-}" ]] && continue
    value="${value%\"}"; value="${value#\"}"
    export "$key=$value"
  done < "$DM_ROOT/.env"
fi

export SPACE="${COCO_SPACE:-reef-decisions}"
export DECIDE_PROVIDER="${DECIDE_PROVIDER:-mock}"
export DM_PARALLEL="${DM_PARALLEL:-6}"
COCO_BIN="$DM_ROOT/node_modules/.bin/coco"
export COCO_BIN

if [[ -t 2 ]]; then _b=$'\e[1m'; _d=$'\e[2m'; _y=$'\e[33m'; _r=$'\e[31m'; _x=$'\e[0m'; else _b=; _d=; _y=; _r=; _x=; fi
say()  { printf '%s\n' "$*" >&2; }
step() { printf '\n%s== %s%s\n' "$_b" "$*" "$_x" >&2; }
note() { printf '%s   %s%s\n' "$_d" "$*" "$_x" >&2; }
warn() { printf '%s ! %s%s\n' "$_y" "$*" "$_x" >&2; }
die()  { printf '%s x %s%s\n' "$_r" "$*" "$_x" >&2; exit 1; }

[[ "${BASH_VERSINFO[0]}" -ge 4 ]] || die "bash 4+ is required (you have $BASH_VERSION). On macOS: brew install bash."
command -v jq >/dev/null || die "jq is required: https://jqlang.org/download/"
[[ -x "$COCO_BIN" ]] || die "coco CLI not found. Run npm install in $DM_ROOT."

coco()   { "$COCO_BIN" "$@"; }
decide() { node "$DM_ROOT/bin/decide.mjs" "$@"; }
# jq with this workshop's modules (lib/*.jq) on the search path.
jqm()    { jq -L "$DM_ROOT/lib" "$@"; }

now_iso() { date -u +%Y-%m-%dT%H:%M:%SZ; }
today()   { date -u +%Y-%m-%d; }

sha12() {
  if command -v sha256sum >/dev/null; then sha256sum "$@" | cut -c1-12
  else shasum -a 256 "$@" | cut -c1-12; fi
}

# A scratch directory per run, removed on exit. Set DM_KEEP=1 to keep it.
WORK="$(mktemp -d "${TMPDIR:-/tmp}/decision-models.XXXXXX")"
export WORK
cleanup() { [[ "${DM_KEEP:-0}" == 1 ]] && note "kept $WORK" || rm -rf "$WORK"; }
trap cleanup EXIT

# Thresholds are policy kept in code: provenance records which file decided.
THRESHOLDS_FILE="${THRESHOLDS_FILE:-$DM_ROOT/policy/thresholds.json}"
THRESHOLDS_REF="thresholds@$(sha12 < "$THRESHOLDS_FILE")"
export THRESHOLDS_FILE THRESHOLDS_REF

# coco_query_all [coco query flags...]: every matching page in $SPACE as one
# JSON array, following hasMore/nextOffset so a big space is not cut at 500.
coco_query_all() {
  local offset=0 acc='[]' page
  while :; do
    page="$(coco query --space "$SPACE" "$@" --limit 500 --offset "$offset" --json)"
    acc="$(jq -c --argjson acc "$acc" '$acc + .items' <<<"$page")"
    [[ "$(jq -r '.hasMore' <<<"$page")" == true ]] || break
    offset="$(jq -r '.nextOffset' <<<"$page")"
  done
  printf '%s\n' "$acc"
}

# fetch_json <coco subcommand...>: page paths on stdin; runs
# `coco <subcommand> <path> --json` for each and prints the results as JSON
# lines, in input order. Calls run in parallel, each to its own file, so
# concurrent output never interleaves.
#   fetch_json page get     # page envelopes (title, content, version)
#   fetch_json page links   # outbound links and backlinks
fetch_json() {
  local dir n=0 path
  dir="$(mktemp -d "$WORK/fetch.XXXX")"
  while IFS= read -r path; do
    [[ -z "$path" ]] && continue
    n=$((n + 1)); printf '%s\0%06d\0' "$path" "$n"
  done | DM_FETCH_CMD="$*" xargs -0 -n2 -P "$DM_PARALLEL" \
    sh -c '"$COCO_BIN" $DM_FETCH_CMD "$1" --json > "$0/$2.json"' "$dir"
  # The loop above ran in a pipeline subshell, so count what landed on disk.
  if compgen -G "$dir/[0-9]*.json" >/dev/null; then jq -c . "$dir"/[0-9]*.json; fi
}
fetch_pages() { fetch_json page get; }

# load_spec <name>: the question spec, from Coconut if it has been published
# there (specs/<name>.json, versioned), else from the repo. Sets SPEC_FILE and
# SPEC_REF; the ref is written to every decision as provenance.
load_spec() {
  local name="$1" envelope
  SPEC_FILE="$WORK/spec-$name.json"
  if [[ "${SPEC_SOURCE:-coconut}" == coconut ]] && envelope="$(coco page get "$SPACE/specs/$name.json" --json 2>/dev/null)"; then
    coco page get "$SPACE/specs/$name.json" --version "$(jq -r .version <<<"$envelope")" > "$SPEC_FILE"
    SPEC_REF="$SPACE/specs/$name.json@v$(jq -r .version <<<"$envelope")"
  else
    cp "$DM_ROOT/specs/$name.json" "$SPEC_FILE"
    SPEC_REF="repo:specs/$name.json@$(jq -r .version "$SPEC_FILE")"
  fi
  export SPEC_FILE SPEC_REF
}

# apply_patches: JSON lines of {"path": "...", "set": {...}} on stdin, each
# written with one `coco meta patch` (metadata only, no page revision). Values
# go over as JSON, so "12" stays a string and 0.8 stays a number. Runs in
# parallel; returns non-zero if any write failed.
apply_patches() {
  tr '\n' '\0' | xargs -0 -n1 -P "$DM_PARALLEL" bash "$DM_ROOT/lib/patch-one.sh"
}
