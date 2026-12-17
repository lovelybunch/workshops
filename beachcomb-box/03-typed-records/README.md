# 03 · Typed records

Turn each signed contract into a `vendor-contract` record: a page stamped from a template whose metadata is a schema (`vendor`, `renewal-date`, `notice-by`, `notice-days`, `auto-renew`, `annual-value`, `status`, `source-file`, `box-file-id`). beachcomb checks every record against the template before writing it. After that, "which contracts renew in the next 90 days?" is a metadata query, with no model in the loop.

The pipeline reuses exercise 02's inventory prompt and goals, then runs `contract-record` (`over: document`, `select` on `signedContract: true`, `output: records`): the model returns a JSON array and each element lands as one page, its fields read as `{{ item.* }}`.

## Run it

Create the template once (the space must exist):

```sh
npx coco page put driftwood-box/templates/vendor-contract --title "Vendor contract" \
  --frontmatter "$(cat template/vendor-contract.json)" --file template/vendor-contract.md
npx coco records types driftwood-box
```

Then:

```sh
../lagoon.mjs run beachcomb.yml --dry-run                  # checks the template and the field mapping
../lagoon.mjs run beachcomb.yml -e parrot --local          # read the records before landing them
../lagoon.mjs run beachcomb.yml -e parrot                  # land 3 records
npx coco records list driftwood-box vendor-contract
npm run renewals -- --as-of 2026-12-17                     # renewal-date in the next 90 days
npm run renewals -- --as-of 2026-12-17 --by notice-by --days 30
```

`npm run renewals` prints the query it runs, so you can copy it:

```sh
coco query --space driftwood-box --filter 'vendor:exists' --filter 'renewal-date>=2026-12-17' \
  --filter 'renewal-date<=2027-03-17' --filter 'beachcomb-source-status:missing' --order-by renewal-date
```

As of 17 December 2026 that returns Coconut Crate Supply (31 January 2027) and Reef Runner Logistics (15 March 2027, from the signed contract, not the draft's 28 February). By notice deadline, Coconut Crate's is today.

## What to look for

- The dry run fails if the template is missing, or if `land.metadata` leaves out a field the template requires. Delete the `notice-by` line from a copy of `beachcomb.yml` and dry-run it: `land.metadata is missing required vendor-contract field(s): notice-by`.
- `.beachcomb/runs/<run-id>/pages/vendor-contracts/*.md` from the `--local` run: one record per signed contract, the draft left out, `notice-by` worked out from the Renewal Date and the notice period, the body citing a section for each term.
- Numbers land as numbers (`annual-value: 176500`), because a metadata value that is exactly one `{{ tag }}` keeps its type.
- Try the built-in mock instead: `../lagoon.mjs run beachcomb.yml -e rehearsal --set logging.dir=.beachcomb/mock`. Every field comes back as `"mock"`, every record is refused (`"renewal-date" must be a date (YYYY-MM-DD)`), no record is written, and the receipt in the space says `INCOMPLETE`. With `--local` the same records are written to disk without the check, all to one path, `mock-record`.

## Trade-offs

- The beachcomb docs say `output: records` has not yet been run against a real model. The first real run is the test of whether the model's JSON matches the landing; read a `--local` run first. The template check stops a malformed record, not a wrong date that is well formed.
- `over: document` gives one record per file, so a deleted file flags exactly its own record (exercise 04). It cannot reconcile a draft with a signed version; that is why the select keeps signed contracts only. A corpus-level records stage could reconcile, but then every record depends on every file.
- `ifExists: update` makes the register follow the drive. If people edit records by hand, use `skip` (the default) or `fail`, so a re-run never overwrites their edits.
- Keep date fields as `YYYY-MM-DD`. The range filters and `--order-by` above were tested with values in that form only.

Next: [04 · The drive changes](../04-incremental/README.md).
