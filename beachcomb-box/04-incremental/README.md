# 04 · The drive changes

A week passes in Box. `npm run tide` changes the stand-in's working copy (`.lagoon/drive`) the way people would:

| Change | File | Why |
| --- | --- | --- |
| changed | `Coconut Crate Supply - Supply Agreement - SIGNED.docx` | Amendment No. 1: Renewal Date moves from 31 January to 31 July 2027 |
| added | `Trade Wind Fuel - Fuel Supply Agreement - SIGNED.md` | the fuel contract finally gets filed; renews 28 February 2027 |
| deleted | `Palm Shade Cold Storage - Warehouse Lease - SIGNED.pdf` | the lease is moved out of the folder |

This exercise re-runs exercise 03's pipeline, so it shares 03's ledger: run 03 first.

## Run it

```sh
npm run tide
../lagoon.mjs changes ../03-typed-records/beachcomb.yml -e parrot          # reads the folder, calls nothing
../lagoon.mjs run ../03-typed-records/beachcomb.yml -e parrot --dry-run    # what would run, what is reused
../lagoon.mjs run ../03-typed-records/beachcomb.yml -e parrot
npx coco query --space driftwood-box --filter beachcomb-source-status=missing
npx coco meta get driftwood-box/vendor-contracts/palm-shade-cold-storage
npm run renewals -- --as-of 2026-12-17
npx coco page get driftwood-box/vendor-register/SOURCE-MANIFEST
```

## What to look for

- `comb changes`: `1 new, 1 changed, 0 moved, 1 deleted, 8 unchanged`. Detection is by content hash, never by name or date: the amended contract kept its name and Box ID and is still "changed".
- The run: `inventory` makes 2 calls and reuses 8; `contract-record` reuses Reef Runner and calls for the two new or changed contracts. Four model calls in total instead of thirteen the first time through (two on a second pass: the ledger still holds the answers for Trade Wind's file, while the Coconut Crate contract, amended again, is read again).
- The dry run undercounts pass 2. It plans from the tags in the ledger, and files that are new or changed since the last run have no tags yet, so the first time through it shows `contract-record` with 1 unit where the real run has 3.
- `🏷️ flagged driftwood-box/vendor-contracts/palm-shade-cold-storage`. The record is not deleted; its metadata gains `beachcomb-source-status: missing`, `beachcomb-source-missing-since` and `beachcomb-source-note`.
- `npm run renewals`: Trade Wind Fuel (28 February 2027) has joined Reef Runner, and Coconut Crate has moved out of the window. The query excludes flagged records.
- `vendor-register/runs/<run-id>-changes` and the receipt for the run: the change report and the reuse, landed as pages.

## Put the tide back

```sh
npm run tide -- --reset
../lagoon.mjs run ../03-typed-records/beachcomb.yml -e parrot
npx coco query --space driftwood-box --filter beachcomb-source-status=missing
```

Now Trade Wind's record is flagged (its file is gone again), and Palm Shade's record is re-landed. Palm Shade's flag stays, though: beachcomb sets the flag when a file disappears but does not clear it when the file comes back, and an `ifExists: update` landing does not remove metadata keys. Clear it by hand once you have checked the record:

```sh
npx coco meta patch driftwood-box/vendor-contracts/palm-shade-cold-storage \
  --set beachcomb-source-status=null --set beachcomb-source-missing-since=null --set beachcomb-source-note=null
```

The same applies the next time you run `npm run tide`: Trade Wind's record comes back but keeps the flag from the reset, so `npm run renewals` leaves it out until you clear it (same command, `trade-wind-fuel`).

## Trade-offs

- Flag, never delete, is the safe default for a register people rely on, but someone has to own the flags. Query them on a schedule and decide: archive, re-file, or clear.
- With an `over: corpus` stage, every page depends on every file, so deleting any one file flags all of that stage's pages. Per-document stages keep the blast radius to one record.
- Box can tell you what changed (events, `modified_at`); beachcomb ignores that and re-reads the folder every run. On a large folder that is many `get_file_content` calls before any model is involved. Narrow the folder, or schedule less often.
- Scheduling is yours: cron, CI or a Coconut space agent running the same command.
