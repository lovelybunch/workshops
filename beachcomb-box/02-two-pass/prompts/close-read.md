<!-- task: close-read -->
## Goals

{{ goals.text }}

## Task

Write working notes on one vendor contract from {{ vars.company }}'s Box
drive. A later reader will rely on these notes without opening the file, so
cite the location (section, page) of every term.

File: `{{ doc.name }}`

Sections, in this order:

- `## Document`: draft or signed, the vendor, the date it was signed.
- `## Key terms`: a table of Renewal Date, notice period in days, auto-renewal, annual fee, each with its location.
- `## Signatures`: who signed for each party, and when.
- `## Changes and amendments`: anything the file says changed an earlier version.
- `## Open questions`: what this file alone cannot settle (for a draft: check the signed version).

<document name="{{ doc.name }}">
{{ doc.text }}
</document>
