#!/usr/bin/env bash
# Run before the session: checks the CLI, each exercise's .env and what is provisioned.
# Keep credentials, vendor IDs and raw provider errors off the workshop screen.
set -uo pipefail

root="$(cd "$(dirname "$0")/.." && pwd)"
problems=0

say()  { printf '%s\n' "$*"; }
warn() { printf '  ! %s\n' "$*"; problems=$((problems + 1)); }

say "tanline $(tanline --version 2>/dev/null || echo 'not found')"
command -v tanline >/dev/null || warn "tanline is not on PATH"

for dir in "$root"/0*/; do
  name="$(basename "$dir")"
  say ""
  say "== $name"
  if [[ ! -f "$dir/.env" ]]; then
    warn "no .env (copy .env.example and fill it in)"
  else
    while IFS='=' read -r key _; do
      [[ -z "$key" || "$key" == \#* ]] && continue
      value="$(grep -E "^${key}=" "$dir/.env" | tail -1 | cut -d= -f2-)"
      if [[ -z "$value" || "$value" == replace-with-* ]]; then
        say "  - $key not set"
      else
        say "  ✓ $key"
      fi
    done < "$dir/.env.example"
  fi
  for config in "$dir"/agents/*/agent.yml; do
    if grep -q '^space: your-' "$config"; then
      say "  - Set space in ${config#"$dir"/} before using that agent."
    fi
  done
  (cd "$dir" && tanline status --json 2>/dev/null) | node -e '
    const fs = require("node:fs");
    for (const {agent, provider, state} of JSON.parse(fs.readFileSync(0, "utf8"))) {
      console.log("  %s / %s: %s", agent, provider, state);
    }
  ' 2>/dev/null || warn "Could not read status. Run tanline status locally for details."
done

say ""
if (( problems > 0 )); then say "$problems problem(s) found."; exit 1; fi
say "Check the keys, spaces and states above for the agents and runtimes you plan to use."
