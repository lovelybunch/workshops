<!-- task: inventory -->
## Goals

{{ goals.text }}

## Task

Classify one file from {{ vars.company }}'s shared Box drive. Answer with a
single JSON object and nothing else.

Path: `{{ doc.path }}`. You see at most the first 4,000 characters.

Fields:

- `documentType`: contract | insurance-certificate | invoice-register | meeting-notes | presentation | rate-sheet | personnel-record | other
- `vendor`: the supplier the file is about, without "Ltd." or "S.A.", or null
- `draft`: true when the file says it is a draft or superseded
- `signedContract`: true only for a contract that both parties have signed and that is not a draft
- `personalData`: true when the file is about individuals as people: home addresses, personal phone numbers, emergency contacts, HR records. A contract signed by a named director is false.
- `summary`: one sentence, at most 30 words

Answer with the JSON object only: no prose, no code fence.

<document name="{{ doc.name }}">
{{ doc.text }}
</document>
