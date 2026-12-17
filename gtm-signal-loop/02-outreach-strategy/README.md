# 02 · Outreach strategy

For each top account, pick the signal to lead with, the voice, and the arm (signal, angle, channel) from the playbook page in Coconut. Claude writes a draft that quotes the verified evidence. The draft is checked against the house rules and stored for a human to approve.

## What it shows

- **Signal decides priority, size decides framing.** [`draft.ts`](./draft.ts) takes the strongest, freshest outreach signal on the account, and the voice from its segment: partner voice for boutique firms (outcomes, peer to peer), practitioner voice for mid-market (how it works, for the person with the mandate).
- **The playbook is a page, not a constant.** The arm comes from the `allocation-<segment>` metadata on `playbook/outreach`, and the whole page is handed to Claude as the brief. When 04 rewrites the playbook, the next `npm run draft` follows it. Ties (as on day one, when every arm has the same share) go to the signal-specific angle, and to LinkedIn when someone is named.
- **Structured drafting** ([`drafter.ts`](./drafter.ts)). `client.beta.messages.parse` with `betaZodOutputFormat` returns `{ subject, body, cited_span }`. The drafting call uses server-side fallbacks, so a declined request is retried on a fallback model instead of stopping the run.
- **Rules checked in code, not just asked for.** The cited span must be verbatim from the evidence. A LinkedIn message (the first after a connect) must contain no ask: no question mark, no call, demo or calendar. Length limits and no exclamation marks. A broken rule gets one retry with the rule spelled out; anything still broken is flagged on the draft for the reviewer.
- **The human step** ([`approve.ts`](./approve.ts)). Drafts land as `draft` records with `status: draft-for-review`. Approving or rejecting is a metadata patch with your name and the date: no new page revision, but a permanent line in `pages.metadataHistory`. A reviewed draft is never overwritten by a later `npm run draft`.

## Run it

```sh
npm run draft
npm run approve                                    # what is waiting, with the text
npm run approve -- palm-ridge-capital              # approve
npm run approve -- tidepool-health --reject "Priya moved to the board; find her successor"
GSL_REVIEWER=noa npm run approve -- coral-key-advisors
```

## What to look for

- Palm Ridge Capital leads with the partner's post (`pain-post:echo:linkedin`), not the hire, because the post is fresher and both are tier 1. The draft opens with the partner's own sentence about the cold-chain memo, and ends with no ask.
- Lagoon Logistics has no named owner (the Head of AI role is open), so the draft says "find the hiring manager" and, while the playbook is still an even split, goes by email. After 04 has run, the learned playbook moves it to LinkedIn.
- Reefline Insurance and Turtle Cove Trust are priority C (one AI programme announcement each), so they are not drafted. An account that reaches B on announcements alone goes on a watch list instead: an announcement stacks with other signals, but is not something to write about on its own.
- `npm run approve -- palm-ridge-capital` prints the status trail from metadata history. Run it twice: the second time it refuses to re-decide.
- In rehearsal the drafts are wooden on purpose. The mock follows the rules; it does not write well. Run with Claude to compare.

## Trade-offs

- **One draft per account.** Real sequences have follow-ups. Add them as further `draft` records with a step number; the approval flow stays the same.
- **Rules in regexes are blunt.** `findAsk` flags any question mark, including one inside the quoted evidence. A blunt rule with a human behind it is the right default for a first message; loosen it only when reviewers keep overruling it.
- **The playbook arm is chosen greedily** for real accounts (largest share). Exploration happens in 04 at volume, where the statistics can use it; on a handful of hand-picked accounts, send your best guess.
- **When not to use it:** for your ten most important accounts, write by hand. Drafting with a model pays off when the volume is high enough that a consistent, checked first draft saves real time, and a person still reads every one.
