# Demo storyboard: Beachcomb over Box

A storyboard for a two-minute demo film of this workshop. It walks 15 shots across four surfaces and carries the talk track line for each. The talk track itself lives in Coconut at `demos/beachcomb-box`.

Open it with any static server:

```bash
cd demo/storyboard
python3 -m http.server 4173      # then http://localhost:4173
```

Arrow keys step through the shots, space plays the sequence, `R` replays a shot's motion and `F` hides the shot list.

## What is real and what is a mock

| Surface | What it is |
| --- | --- |
| Box | A mock file browser, labelled on screen as a stand-in. File names, sizes and file IDs are what Box Lagoon serves. The clause text is quoted from the files. |
| Terminal | Real output. `transcripts/` holds one file per command from a single run of the workshop. `build.mjs` copies lines out of them into `transcripts.js`; it writes no output text, and every cut is marked with the number of lines left out. |
| Coconut | Real captures of the Coconut web app (v0.12.27) from a local sandbox, in `storyboard/img/`. |
| Claude | A scripted mock, labelled on screen. The tool name and arguments match the Coconut Context connector. Every figure in the answers comes from the records the run wrote. |

The run used the Box stand-in and the parrot, not Box and not a real model. The dry run is the exception: it plans against the real models named in `02-two-pass/beachcomb.yml`.

## The run behind the transcripts

From a clean sandbox (an empty `driftwood-box` space, `npm run tide -- --reset`, no `.beachcomb` folders):

```bash
cd 02-two-pass
../lagoon.mjs validate beachcomb.yml
../lagoon.mjs run beachcomb.yml --dry-run
../lagoon.mjs run beachcomb.yml -e parrot

cd ../03-typed-records
npx coco page put driftwood-box/templates/vendor-contract --title "Vendor contract" \
  --frontmatter "$(cat template/vendor-contract.json)" --file template/vendor-contract.md
../lagoon.mjs run beachcomb.yml -e parrot

cd ..
npm run renewals -- --as-of 2026-12-17
npm run renewals -- --as-of 2026-12-17 --by notice-by --days 30

npm run tide
cd 04-incremental
../lagoon.mjs changes ../03-typed-records/beachcomb.yml -e parrot
../lagoon.mjs run ../03-typed-records/beachcomb.yml -e parrot
```

This is not the workshop's teaching order. The workshop rehearses with `--local` before it lands; the film lands on the first run so that each terminal scene is one command.

To refresh the terminal scenes after a new run, replace the files in `storyboard/transcripts/` and run `node storyboard/build.mjs`. The script stops if a line it expects is missing.

## Before this becomes a film

- Run `npm run box-tools` against a real Box account and fix the mapping. Nothing here has been run against Box.
- Re-run without `-e parrot` so the model names on screen match the narration.
- Re-capture Coconut on the film's date. The run IDs and the missing-since date carry the capture date, 19 December 2026, while the queries use `--as-of 2026-12-17`.
