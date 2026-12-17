# 02 · Two passes over Box

The shape of a data-room ingestion, on a freight company's shared drive:

| Stage | Over | Model | What it does |
| --- | --- | --- | --- |
| `inventory` | every file, `head: 4000` | fast | One cheap call per file, reading only its opening. Returns JSON: `documentType`, `vendor`, `draft`, `signedContract`, `personalData`, `summary`. |
| `close-read` | `select` on `documentType: contract` | deep | Working notes per contract (draft and signed), every term cited to a section. One page per contract. |
| `digest` | the corpus, `select` with `exclude: true` on `personalData` | deep | One page: what is in the folder, the dates that matter, where files disagree. Never sees the crew contacts. |

Around them: `goals.md` (read by every prompt as `{{ goals.text }}`), a `budget`, a source manifest, a change report, a corpus map grouped by the inventory's tags, and a receipt.

## Run it

```sh
../lagoon.mjs run beachcomb.yml --dry-run                  # the real models' plan and cost floor
../lagoon.mjs run beachcomb.yml -e parrot --local          # offline, answers that depend on the file
../lagoon.mjs run beachcomb.yml -e parrot                  # land in driftwood-box
../lagoon.mjs run beachcomb.yml -e parrot                  # again: 0 calls, pages updated in place
```

The dry run needs no model key. It lists every page it would land and checks the space exists. It counts every file for pass 2, because the tags do not exist yet; the real run sends 4 files to `close-read` and 9 to `digest`.

## What to look for

- The run output: `select: 4 of 10 document(s) pass inventory.documentType` and `select: 9 of 10 document(s) pass inventory.personalData (excluded)`.
- `grep -rl "Pineapple Lane" .beachcomb/runs/*/prompts`: the only prompt that contains the crew's home addresses is the inventory prompt for that file. Pass 1 has to read a file to tag it.
- `mango-freight/drive-digest`: the parrot's digest lists 9 files read, the dates between December 2026 and June 2027, and that the Reef Runner draft says 28 February 2027 where the signed contract says 15 March 2027.
- `mango-freight/drive-map`: the corpus map, files grouped by `documentType` and `vendor`, each contract linking to its close-read page.
- `mango-freight/contracts/*`: metadata carries `box-file-id` (`{{ doc.id }}`), so every page points back to the Box file.
- The landing run after `--local` makes no model calls: the ledger reuses the saved answers, and only the writes to Coconut happen.

## Trade-offs

- The inventory prompt's definitions of "contract" and "personal data" are the part most likely to need tuning on a real drive. Read the `--local` tags before spending on the deep model.
- `select` can keep out a whole file, not part of one. A contract with a signatory's home address in an annex goes to pass 2 whole.
- Pass 1 still sends the personal-data file to a model. If that is not acceptable, keep the file out of the listing with `exclude` globs or a narrower folder.
- `ifExists: update` writes a new revision on every landing run, even when nothing changed (the `run-id` metadata changes). Drop per-run metadata, or use `skip`, if the revision history matters.
- The parrot's answers only work on this drive. Its job is to make the selection visible, not to be right about your files.

Next: [03 · Typed records](../03-typed-records/README.md).
