# 01 · Rehearsal

The smallest useful pipeline over a Box folder: summarise each file with a cheap model, then write one overview with a stronger one. It is the shape `comb init` scaffolds, with the `local` source swapped for an `mcp` source mapped to Box's remote MCP server.

It shows the mapping working end to end without a Box account, a model key or Coconut: the stand-in server lists the folder in pages of 4, skips the `Archive` folder, returns each file as text, and beachcomb's built-in `mock` models answer every call.

## Run it

```sh
../lagoon.mjs validate beachcomb.yml                       # the file only, touches nothing
../lagoon.mjs run beachcomb.yml -e rehearsal --dry-run     # reads the folder, plans 11 calls
../lagoon.mjs run beachcomb.yml -e rehearsal --local       # mock models, pages to disk
../lagoon.mjs run beachcomb.yml -e rehearsal --local       # again: 11 reused, 0 calls
npx comb run beachcomb.yml -e files --local                # the same files read from disk
```

`npx comb run beachcomb.yml -e rehearsal --dry-run` on its own fails with `nothing to substitute for {{ $env.BOX_TOKEN }}`: without `lagoon.mjs` the source is still real Box, and the token header needs a URL from the command line.

## What to look for

In `.beachcomb/runs/<run-id>/`:

- `pages/box-rehearsal/SOURCE-MANIFEST.md`: one row per file with its Box ID, modified time, size and SHA-256. Every name ends in `.md`, because Box hands over text (see the main README).
- `pages/box-rehearsal/runs/<run-id>.md`: the receipt. Calls, reuse, tokens and cost per stage and per file type, and the corpus changes since the last run.
- `prompts/summarize/q4-vendor-review-pptx.md` and `invoices-fy2026-xlsx.md`: what a deck and a spreadsheet look like by the time a model reads them (`[slide N]` markers, pipe tables).
- `pages/box-rehearsal/summaries/*.md`: mock output, obviously not a summary. The point is the path, title and metadata.
- `log.jsonl`: one event per document, call and landing.

Then compare `.beachcomb/files/<run-id>/pages/box-rehearsal/SOURCE-MANIFEST.md` from the `files` run. The `.md` and `.csv` files hash the same both ways (their text is their bytes); the Word, Excel, PowerPoint and PDF files do not, because over MCP beachcomb hashes Box's text and from disk it hashes the file. The `files` environment has its own `logging.dir`: sharing one ledger between two sources makes every file look deleted and re-added.

## Trade-offs

- The mock proves the plumbing, not the prompts. It answers every document the same way, so anything that depends on what a file says (selection, typed records) needs the parrot (exercises 02 to 04) or a real model.
- Change detection over Box is only as stable as Box's text extraction. If Box changes how it renders a spreadsheet, every spreadsheet looks changed and is re-read.
- For a folder you comb once, this is more ceremony than asking an assistant connected to Box. The ledger, manifest and receipt earn their keep on the second and later runs.

Next: [02 · Two passes over Box](../02-two-pass/README.md).
