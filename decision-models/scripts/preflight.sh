#!/usr/bin/env bash
# Run before the session: tools, .env, Coconut, the space, and the provider keys.
# Prints what is set, never the values.
set -uo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
problems=0
say()  { printf '%s\n' "$*"; }
good() { printf '  ok %s\n' "$*"; }
warn() { printf '  !  %s\n' "$*"; problems=$((problems + 1)); }

say "== Tools"
if (( BASH_VERSINFO[0] >= 4 )); then good "bash $BASH_VERSION"; else warn "bash $BASH_VERSION is too old: need 4+ (macOS: brew install bash)"; fi
if command -v jq >/dev/null; then good "$(jq --version)"; else warn "jq not found: https://jqlang.org/download/"; fi
if command -v node >/dev/null && (( $(node -p 'process.versions.node.split(".")[0]') >= 22 )); then
  good "node $(node --version)"
else
  warn "Node.js 22 or later is required"
fi
if [[ -x "$root/node_modules/.bin/coco" ]]; then good "coco $("$root/node_modules/.bin/coco" --version)"; else warn "coco CLI missing: run npm install in $root"; fi

say ""
say "== .env"
if [[ ! -f "$root/.env" && -n "${COCO_API_KEY-}" ]]; then
  say "  -  no .env: using COCO_* from your shell"
elif [[ ! -f "$root/.env" ]]; then
  warn "no .env (cp .env.example .env, then fill it in)"
else
  while IFS='=' read -r key _; do
    [[ -z "$key" || "$key" == \#* ]] && continue
    value="${!key-}"
    [[ -z "$value" ]] && value="$(grep -E "^${key}=" "$root/.env" | tail -1 | cut -d= -f2-)"
    if [[ -z "$value" || "$value" == replace-with-* ]]; then say "  -  $key not set"; else good "$key"; fi
  done < "$root/.env.example"
fi

# The rest needs lib/common.sh (it loads .env the same way every script does).
[[ -x "$root/node_modules/.bin/coco" ]] && command -v jq >/dev/null || { say ""; say "$problems problem(s) found."; exit 1; }
# shellcheck source=../lib/common.sh
source "$root/lib/common.sh"
trap - EXIT; rm -rf "$WORK"

say ""
say "== Coconut"
if coco health --quiet >/dev/null 2>&1; then good "API reachable"; else warn "cannot reach the Coconut API (check COCO_BASE_URL)"; fi
if who="$(coco whoami --json 2>/dev/null)"; then
  good "key works ($(jq -r '"\(.principal.kind), scopes: \(.principal.scopes | join(", "))"' <<<"$who"))"
else
  warn "the API key was refused (check COCO_API_KEY)"
fi
if coco spaces list --json 2>/dev/null | jq -e --arg s "$SPACE" 'any(.items[]?; .slug == $s)' >/dev/null; then
  good "space $SPACE"
  types="$(coco records types "$SPACE" --json 2>/dev/null | jq -r '[.items[].name] | join(", ")')"
  if [[ "$types" == *ticket* ]]; then
    good "seeded: record types $types"
    for spec in triage hygiene freshness; do
      v="$(coco page get "$SPACE/specs/$spec.json" --json 2>/dev/null | jq -r .version)"
      [[ -n "$v" ]] && good "spec $spec published (v$v)" || say "  -  spec $spec not published yet (run ./scripts/seed.sh)"
    done
  else
    say "  -  not seeded yet: run ./scripts/seed.sh"
  fi
else
  warn "space $SPACE not found for this key (create it in Coconut, or set COCO_SPACE)"
fi

say ""
say "== Decision model: $DECIDE_PROVIDER (judge: ${JUDGE_PROVIDER:-mock})"
need_key() { if [[ -n "${!1-}" && "${!1}" != replace-with-* ]]; then good "$1"; else warn "$1 is needed for $2"; fi; }
for provider in $(printf '%s\n' "$DECIDE_PROVIDER" "${JUDGE_PROVIDER:-mock}" | sort -u); do
  case "$provider" in
    mock) good "mock: offline and deterministic, no key needed" ;;
    openai) if [[ -n "${AZURE_OPENAI_ENDPOINT-}" ]]; then need_key AZURE_OPENAI_API_KEY openai; else need_key OPENAI_API_KEY openai; fi ;;
    gemini) need_key GEMINI_API_KEY gemini ;;
    claude) need_key ANTHROPIC_API_KEY claude ;;
    *) warn "unknown provider $provider (mock, openai, gemini, claude)" ;;
  esac
done

say ""
if (( problems > 0 )); then say "$problems problem(s) found."; exit 1; fi
say "Ready. Start with ./scripts/seed.sh, then ./01-triage/triage.sh"
