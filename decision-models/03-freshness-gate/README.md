# 03 · Freshness gate

Is the crew handbook still true? Each handbook page is judged against the notices and incidents that link to it and took effect after the page was last reviewed. Two questions: `staleness` (an ordered score: current, drift, outdated, contradicted) and `contradiction` (yes/no).

## Run

```sh
./03-freshness-gate/freshness.sh            # judge pages with new evidence
./03-freshness-gate/freshness.sh --race     # rehearse a concurrent edit on the first banner
./03-freshness-gate/freshness.sh --all      # ignore cached verdicts
./03-freshness-gate/freshness.sh --check    # look-ups only: which verdicts still apply?
./03-freshness-gate/new-notice.sh           # news arrives for the pool page
```

## How it works

1. **Gather, deterministically.** `coco page links` gives each page's backlinks. Only `notice` records with `effective` later than the page's `reviewed-on` count. No newer evidence means nothing to judge, so no model call: `breakfast` has an older notice, and `turtle-beach-rules` has none.
2. **Fingerprint.** `freshness-evidence` records the page version and every evidence page's version, like `v1|notices/2026-11-ferry-winter-timetable@1`. Same fingerprint, same verdict: the page is skipped.
3. **Ask.** The input is the page, then `=== NEWER EVIDENCE ===`, then each notice. Earlier banners are stripped first: judge the page, not your own note on it.
4. **Banner, with If-Match.** When the verdict is `outdated` or worse and confident enough, the script writes a warning into the page with `coco page edit`, using `lib/banner-editor.sh` as the `$EDITOR`. `coco` reads the page, pins its version, runs the "editor", and saves with If-Match.
5. **Record.** `coco meta patch` stores the verdict and `freshness-version`: the version it applies to.

## The race

With `--race`, the banner editor plays Kiri from the boathouse, who corrects the ferry times at the very moment the banner is being saved. `coco page edit` exits with code 6 (concurrent edit). The script re-gathers, judges the new version, finds the page now agrees with the notice, and writes no banner.

Without If-Match, the banner would have landed on the corrected page, warning everyone off times that were now right. The editor also refuses (exit 3, so `coco` exits 1) if the page it is handed is not the text that was judged; the script treats that the same way. If-Match protects the gap between read and write; that check protects the gap between judging and reading.

## What to look for

- `coco page versions reef-decisions/handbook/ferry-schedule`: Kiri's fix, and no banner after it.
- The final table's last column. A verdict whose `freshness-version` is not the page's current version says "STALE VERDICT". Edit a page by hand (`npx coco page edit reef-decisions/handbook/guest-wifi`), then run `freshness.sh --check` to see it, and `freshness.sh` to judge it again.
- `new-notice.sh`, then `freshness.sh`: only `pool-hours` is judged again. Every other page is a look-up.
- `spa-menu` comes out `contradicted` where the gold label says `outdated`. The new prices start on 1 January, so the page is not wrong yet. Dates in evidence are hard for any judge, and both labels put up a banner anyway.

## Trade-offs

- Metadata writes create no page revision, so a verdict in metadata can silently outlive the text it judged. Pinning `freshness-version` is what makes it safe to read later.
- The gate ignores evidence that does not link to the page. That keeps the input small and the reasoning traceable, and it misses news that never links back. Exercise 02 shows `coco search` as a weaker second channel.
- A banner is a page revision people will see. Keep its threshold strict: a false alarm on a handbook page costs trust.
