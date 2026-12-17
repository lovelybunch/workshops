# Beachcomb over Box

Comb a Box drive into Coconut with [beachcomb](https://www.beachcomb.ai): declarative YAML pipelines that read a corpus, run it through models and land cited, versioned pages in a Coconut space through the `coco` CLI.

beachcomb has no native Box source (`box` is reserved in its schema but not implemented). The supported route is an `mcp` source: you map Box's remote MCP server by hand, telling beachcomb which tool lists a folder and which tool reads a file. This workshop builds that mapping, then rehearses everything offline against **Box Lagoon**, a local stand-in server that speaks the same tool names over the synthetic shared drive of Mango Freight Co., a small inter-island freight company.

1. **Rehearsal**: summarise every file in a Box folder with mock models, pages to disk, and read the manifest and receipt.
2. **Two passes over Box**: a cheap inventory tags every file, a stronger model close-reads the contracts only, and a digest never sees the file of personal data.
3. **Typed records**: one `vendor-contract` record per signed contract, validated against a space template, so a metadata query answers "what renews in the next 90 days?" without a model.
4. **The drive changes**: amend one contract, add one, delete one; see what `comb changes` reports, what a re-run reuses, and which records get flagged as stale.

Start each section in the `beachcomb-box` folder.

## Setup

You'll need Node.js 24 or later (beachcomb's `engines` field says `>=24`) and npm. Python 3 is only needed to regenerate the synthetic drive.

```sh
npm install
npx comb --version     # 0.1.1
npx coco --version     # 0.4.0
```

This installs `beachcomb` (`comb`), `coconut` (`coco`) and `@modelcontextprotocol/sdk` (for the stand-in server and the tool lister) into the workshop folder.

Copy `.env.example` to `.env`. The rehearsals need nothing in it. For the real path, set `BOX_TOKEN` and `ANTHROPIC_API_KEY`, and either sign in to Coconut once with `npx coco auth login` or set `COCO_BASE_URL` and `COCO_API_KEY`. Secrets live only in `.env`, never in `beachcomb.yml`.

Then check everything and run the offline tests:

```sh
npm run preflight    # Node, CLIs, .env names, the stand-in server, Coconut and the space
npm run selftest     # offline: the drive, the stand-in, the parrot, two whole pipelines
```

The exercises land in a space called `driftwood-box`. Use any space you own: create it in Coconut, then pass `--set target=<slug>` to `comb` and `--space <slug>` to the scripts, or edit `target:` in each `beachcomb.yml`.

### The drive

`box-lagoon/drive/` is Mango Freight Co.'s shared folder. Everything in it is invented, including the people and the phone numbers. `scripts/make_drive.py` generates it (same bytes on every run); the outputs are committed.

| File | Format | What it is |
| --- | --- | --- |
| `Reef Runner Logistics - Master Services Agreement - DRAFT v2.docx` | Word | a draft: renews 28 Feb 2027, 30 days' notice |
| `Reef Runner Logistics - Master Services Agreement - SIGNED.pdf` | PDF | the signed version: renews 15 Mar 2027, 60 days' notice |
| `Coconut Crate Supply - Supply Agreement - SIGNED.docx` | Word | renews 31 Jan 2027, 45 days' notice |
| `Palm Shade Cold Storage - Warehouse Lease - SIGNED.pdf` | PDF | renews 30 Jun 2028, no auto-renewal |
| `Certificate of Insurance - Reef Runner Logistics 2026.pdf` | PDF | cargo cover, expires 15 Jan 2027 |
| `Invoices FY2026.xlsx` | Excel, 2 sheets | invoices and totals by vendor |
| `2026-11-20 Vendor Sync Notes.md` | Markdown | meeting notes that apply the contracts |
| `Q4 Vendor Review.pptx` | PowerPoint | slides with a table and speaker notes |
| `Freight Lanes and Rates.csv` | CSV | lanes and rates |
| `Crew Emergency Contacts.docx` | Word | personal data: home addresses, personal phones |
| `Archive/` | folder | skipped: an `mcp` source lists one level |

`box-lagoon/tide/` holds the two files exercise 04 swaps in. To regenerate both folders (only if you change the script):

```sh
python3 -m venv .venv && . .venv/bin/activate
pip install -r scripts/requirements-drive.txt
npm run make-drive
```

### The Box mapping

Every pipeline has the same source. This is the part to check against your own Box connection:

```yaml
sources:
  corpus:
    type: mcp
    folder: "0"                       # Box folder ID, quoted ("0" is All Files)
    server:
      url: https://mcp.box.com
      headers:
        Authorization: "Bearer {{ $env.BOX_TOKEN }}"
    list:
      tool: list_folder_content_by_folder_id
      args: { folder_id: "{{ source.folder }}", limit: 100 }
      items: entries                  # where the array is in the result
      fields: { id: id, name: name, mimeType: type, modifiedTime: modified_at }
      page: { arg: marker, from: next_marker }
      extensions: { file: md }        # Box returns text, so read every file as markdown
      skip: [folder, web_link]
    read:
      tool: get_file_content
      args: { file_id: "{{ file.id }}" }
      text: content
```

What is known and what is a guess:

- **Known, from Box's documentation:** the hosted server is at `https://mcp.box.com` and uses OAuth bearer tokens; the self-hosted community server is discontinued. The tool names above are the ones Box documents: `list_folder_content_by_folder_id` (paged; the root folder is `"0"`), `get_file_content` (text extraction, files under 50 MB), `search_files_keyword`, `get_file_details`, `get_folder_details`, `who_am_i`.
- **A guess:** every argument name (`folder_id`, `limit`, `marker`, `file_id`) and every result field (`entries`, `type`, `modified_at`, `next_marker`, `content`). They follow the Box REST API, but we could not call Box from where this workshop was built. Before your first real run, ask your server:

```sh
npm run box-tools                                   # every tool with its input schema
npm run box-tools -- --call list_folder_content_by_folder_id '{"folder_id":"0"}'
npm run box-tools -- --call get_file_content '{"file_id":"<an id from the listing>"}'
```

Then fix `list.args`, `items`, `fields`, `page` and `read` to match. If `get_file_content` returns plain text rather than JSON, use `text: "."`.

Three beachcomb rules shape this mapping (all confirmed against beachcomb 0.1.1):

- **Box returns text, not bytes.** beachcomb picks its extractor from the file name, so a `.docx` name with markdown inside fails to parse. `fields.mimeType: type` plus `extensions: { file: md }` renames every Box file to `<name>.md` (`Lease.pdf` arrives as `Lease.pdf.md`), and folders and web links are skipped by the same field. The SHA-256 that drives change detection is then a hash of Box's text, not of the file.
- **Page tokens must be strings.** beachcomb follows `page.from` only when it finds a non-empty string there; a numeric offset ends the listing after page one.
- **Secrets only go to a URL you typed.** `{{ $env.BOX_TOKEN }}` in a header is rendered only when the same URL is also given on the command line with `--set sources.corpus.server.url=...`. Without it the run stops with `nothing to substitute for {{ $env.BOX_TOKEN }}`, even when the token is set. A pipeline file from someone else cannot send your token to their server.

Two more `--set` details: a numeric value is parsed as JSON, so a Box folder ID must be quoted (`--set 'sources.corpus.folder="123456789"'`), and beachcomb does not pass `.env` values on to the `coco` it starts.

### Box Lagoon, the stand-in

`box-lagoon/server.mjs` is a stdio MCP server with the six Box tool names over `.lagoon/drive`, a working copy of `box-lagoon/drive` made on first start. It is not Box, and Box's real field names may differ:

- Results are JSON shaped like the Box REST API: `entries`, `type`, `id`, `name`, `modified_at`, `next_marker`, and `content` for text.
- It returns at most 4 entries a page, so the `page` mapping is exercised.
- It extracts text with beachcomb's own extractor. Box's text for a spreadsheet or a deck will be formatted differently.
- IDs are numeric strings derived from the path, so they survive edits.

beachcomb only takes a local server's command from the command line, never from the YAML. The raw form, from an exercise folder:

```sh
npx comb run beachcomb.yml -e rehearsal --local \
  --set "sources.corpus.server={\"command\":\"node\",\"args\":[\"$PWD/../box-lagoon/server.mjs\"]}"
```

A whole-object `--set` replaces the YAML's `server` block (URL and headers) instead of merging into it; setting only `server.command` fails with `set either url (remote) or command (local), not both`. `lagoon.mjs` does this for you, and also loads `.env` into the environment (so `coco` sees `COCO_*`) and starts the parrot:

```sh
../lagoon.mjs run beachcomb.yml -e rehearsal --local      # same as above
```

**The parrot** (`box-lagoon/parrot.mjs`) is a rule-based stand-in model behind an OpenAI-compatible endpoint on port 8799. beachcomb's built-in `mock` provider answers every document the same way, so it cannot show a personal-data file being kept out or land a typed record with a real date. The parrot reads each prompt's `<!-- task: ... -->` line and the `<document>` tags and copies terms out with regular expressions written for this drive. It repeats what it reads and never thinks. The `parrot` environment in each pipeline points the models at it with `provider: openai-compatible`; it keeps the real models' prices, so its receipts show a cost for tokens that cost nothing.

## 01 · Rehearsal

The shape `comb init` scaffolds (summarise each file, then one overview), with the local folder swapped for Box. Always validate, then dry-run, then run:

```sh
cd 01-rehearsal
../lagoon.mjs validate beachcomb.yml
../lagoon.mjs run beachcomb.yml -e rehearsal --dry-run
../lagoon.mjs run beachcomb.yml -e rehearsal --local
../lagoon.mjs run beachcomb.yml -e rehearsal --local       # again: 0 calls, 11 reused
```

Read what it left in `.beachcomb/runs/<run-id>/`: `pages/box-rehearsal/SOURCE-MANIFEST.md` (Box IDs and hashes), `pages/box-rehearsal/runs/<run-id>.md` (the receipt), `prompts/summarize/` (what a PDF or a deck looks like by the time a model sees it) and `log.jsonl`.

Then read the same files straight from disk, so beachcomb extracts the Office files and PDFs itself, and compare the manifests:

```sh
npx comb run beachcomb.yml -e files --local
```

See [01-rehearsal/README.md](01-rehearsal/README.md).

## 02 · Two passes over Box

Pass 1 tags every file from its first 4,000 characters (`head`, `output: json`). Pass 2 close-reads only what pass 1 tagged as a contract (`select`), and a digest reads everything except what pass 1 tagged as personal data (`select ... exclude: true`). See the plan and cost with the real models before spending anything:

```sh
cd 02-two-pass
../lagoon.mjs run beachcomb.yml --dry-run                  # 21 calls planned, input cost floor about $0.04, no key needed
../lagoon.mjs run beachcomb.yml -e parrot --local
grep -rl "Pineapple Lane" .beachcomb/runs/*/prompts       # only the inventory prompt
../lagoon.mjs run beachcomb.yml -e parrot                  # land in the space: 0 calls, all reused
npx coco page get driftwood-box/mango-freight/drive-digest
```

See [02-two-pass/README.md](02-two-pass/README.md).

## 03 · Typed records

Create the template once, then land one record per signed contract and ask Coconut, not a model, what renews soon:

```sh
cd 03-typed-records
npx coco page put driftwood-box/templates/vendor-contract --title "Vendor contract" \
  --frontmatter "$(cat template/vendor-contract.json)" --file template/vendor-contract.md
../lagoon.mjs run beachcomb.yml --dry-run                  # checks the template and the field mapping
../lagoon.mjs run beachcomb.yml -e parrot --local
../lagoon.mjs run beachcomb.yml -e parrot
npx coco records list driftwood-box vendor-contract
npm run renewals -- --as-of 2026-12-17                     # renewal-date in the next 90 days
npm run renewals -- --as-of 2026-12-17 --by notice-by --days 30
```

The drive is dated December 2026; `--as-of` pins "today" so the answer matches this README. See [03-typed-records/README.md](03-typed-records/README.md).

## 04 · The drive changes

The tide comes in: Coconut Crate signs an amendment, Trade Wind's fuel contract is filed, and the Palm Shade lease leaves the folder.

```sh
cd 04-incremental
npm run tide
../lagoon.mjs changes ../03-typed-records/beachcomb.yml -e parrot
../lagoon.mjs run ../03-typed-records/beachcomb.yml -e parrot --dry-run
../lagoon.mjs run ../03-typed-records/beachcomb.yml -e parrot
npx coco query --space driftwood-box --filter beachcomb-source-status=missing
npm run renewals -- --as-of 2026-12-17
```

See [04-incremental/README.md](04-incremental/README.md).

## Against real Box

None of this was run against Box: the sandbox it was built in cannot reach `mcp.box.com`. Expect to adjust the mapping. The order of steps:

1. Get an OAuth access token for an app that is allowed to use the Box MCP server (Box's guide prefers enabling the **Box MCP Server** integration in the Admin Console). Put it in `.env` as `BOX_TOKEN`. Box access tokens expire after about an hour, and beachcomb does not refresh them.
2. `npm run box-tools`, then `--call` the list and read tools, and fix the mapping in each `beachcomb.yml`.
3. From an exercise folder, with the URL and your folder ID on the command line:

```sh
npx comb validate beachcomb.yml --set sources.corpus.server.url=https://mcp.box.com
npx comb run beachcomb.yml --dotenv ../.env --dry-run \
  --set sources.corpus.server.url=https://mcp.box.com \
  --set 'sources.corpus.folder="123456789"'
npx comb run beachcomb.yml --dotenv ../.env --local \
  --set sources.corpus.server.url=https://mcp.box.com \
  --set 'sources.corpus.folder="123456789"'
```

Drop `--local` to land. Without `-e`, the models are Claude (`ANTHROPIC_API_KEY`); they have not been run against this workshop, and the beachcomb docs say `output: records` has not yet been exercised with a real model, so read a `--local` run of exercise 03 before landing it.

## When not to use this

- **One-off questions about a few files.** Connect Box to your assistant directly; a pipeline pays off when the same folder is combed again and again.
- **Files that must not leave Box at all.** Pass 1 reads every file it lists, including the personal-data file, to tag it. Keep such folders out of the listing (`exclude` globs or a narrower folder ID) instead of relying on a tag.
- **Large or deep drives.** An `mcp` source lists one folder level and at most 200 pages of results. Use one source per folder, or wait for a native Box source.
- **When you need the original bytes.** Box's text extraction is what gets hashed, read and cited. Layout, images and formulas do not survive it.

## Cleanup

```sh
npm run tide -- --reset                                    # the stand-in drive as committed
rm -rf .lagoon */.beachcomb                                # ledgers, run logs, local pages
```

Coconut's API does not delete shared pages, so pages landed in your space stay. Re-running is safe: landings update in place. To clear a stale flag by hand, see exercise 04.
