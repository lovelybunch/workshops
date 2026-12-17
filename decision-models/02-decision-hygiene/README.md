# 02 · Decision-log hygiene

A decision log rots quietly: decisions get replaced, stall, or lose their owner, and nobody updates the page. This exercise asks four yes/no questions about every decision, all in **one request**, and turns the answers into a status with rules you can read.

## Run

```sh
./02-decision-hygiene/hygiene.sh          # decisions whose evidence changed since the last check
./02-decision-hygiene/hygiene.sh --all    # every decision again
```

## How it works

1. `coco records list <space> decision`, then `coco page get --json` and `coco page links --json` for each record. A backlink from another decision with a later `decided-on` is the only thing that can supersede a decision. `coco search` adds pages that mention a decision without linking to it, as titles only: full-text search ORs its tokens and does not stem, so a mention is weaker evidence than a link.
2. The shared input is the **whole log**, one section per decision, with its metadata, its text and the line of any later decision that links to it.
3. The spec in `specs/hygiene.json` holds question templates. `jq` expands them once per decision (`fish-taco-tuesday.relevant`, `fish-taco-tuesday.blocked`, ...). `owner-named` is only asked where the record has no `owner`: never ask a model for something you can look up.
4. The rules, in order (from `hygiene.sh`):

   | If | Then |
   | --- | --- |
   | p(superseded) high, and a later decision links here | `superseded` (and `superseded-by` names it) |
   | p(superseded) high, but nothing links here | `review`: the model claims a replacement nobody can point to |
   | p(blocked) high | `blocked` |
   | p(relevant) low | `stale` |
   | no `owner` field, and p(owner-named) low | `needs-owner` |
   | any answer in its middle band | `review` |
   | otherwise | `healthy` |

5. `coco meta patch` writes the status, all four probabilities and provenance to each decision.

## What to look for

- "ONE request, 45 questions": one prefill pass over about 7,000 characters, instead of 14 requests that each repeat the log.
- The table against the gold labels. `night-snorkel-ban` says "We were waiting on the marine survey", which a keyword rule would call blocked; the next sentence says the survey arrived. The tiki bar is the honest miss: closed for renovation, and the mock calls it healthy.
- Run it twice. The second run asks nothing, because no decision or linking page changed since `decided-at`.
- Edit a decision (`npx coco page edit reef-decisions/decisions/fish-taco-tuesday`) and run again: only that decision's questions are asked, with the whole log still as context.

## Trade-offs

- One big request is cheap and lets questions see each other's context, but every answer now depends on the whole input. A long log dilutes attention; past a few hundred questions, split by area.
- Rule order is policy. Putting `blocked` before `stale` says "a blocked decision is still worth chasing". Change the order and you change what people get asked to do.
- Probabilities per decision are stored (`p-relevant`, `p-blocked`, ...), so you can change the rules later and re-derive the status without a model call.
