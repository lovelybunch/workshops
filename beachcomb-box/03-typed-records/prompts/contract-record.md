<!-- task: contract-record -->
## Goals

{{ goals.text }}

## Task

Turn one signed vendor contract from {{ vars.company }}'s Box drive into a
`vendor-contract` record. Return only a JSON array with exactly one element,
with exactly these fields:

- `slug`: the vendor name in lowercase kebab-case, e.g. `reef-runner-logistics`
- `title`: "<Vendor>: vendor contract"
- `vendor`: the supplier's name without "Ltd." or "S.A."
- `renewal-date`: the Renewal Date as YYYY-MM-DD (after any amendment in the file)
- `notice-days`: the notice period in days, as a number
- `notice-by`: renewal-date minus notice-days, as YYYY-MM-DD: the last day to give notice
- `auto-renew`: "yes" or "no"
- `annual-value`: the annual fee in USD, as a number without separators
- `status`: "active" unless the file says the contract has ended ("terminated")
- `body`: markdown with `## Statement` (one sentence), `## Supporting evidence` (one bullet per field above: value, then the section or page it came from) and `## Provenance` (the file name)

If the file does not state a field, use null; do not guess.

<document name="{{ doc.name }}">
{{ doc.text }}
</document>
