# 03 · Response analysis

Four weeks of outreach split evenly across arms, then a report that says what the replies do and do not tell you yet. The replies come from a simulator with a hidden truth, so you can check the report against reality afterwards.

## What it shows

- **A simulator with ground truth** ([`../shared/sim.ts`](../shared/sim.ts)). `TRUE_RATES` holds a reply rate for every arm in every segment. Each week 150 synthetic accounts show a fresh signal, the team drafts 80, a simulated reviewer approves about 92%, and replies are drawn from the truth. A reply is decided by (seed, week, account, arm), so two policies that send the same account the same arm get the same answer.
- **Ledgers as JSON pages.** Each week lands as `outcomes/week-NN.json`. A page whose path ends in `.json` is stored and returned verbatim, which suits data that a script reads back.
- **Beta-Binomial posteriors** ([`../shared/stats.ts`](../shared/stats.ts)). With a Beta(1, 9) prior (a 10% reply rate, worth about ten sends) and *r* replies from *n* sends, an arm's rate is Beta(1 + r, 9 + n - r). The report shows the posterior mean and a 95% credible interval.
- **"Is this difference real?"** as a probability: P(leader's true rate > runner-up's), computed exactly (closed form for integer parameters), with a plain verdict: real at 95%+, leaning at 80%+, otherwise can't tell yet. P(best) per arm comes from 20,000 seeded posterior draws.
- **Minimum sample guidance.** The classic two-proportion formula says how many sends per arm it takes to separate the two observed rates (10% vs 15% needs about 686 per arm at 5% significance and 80% power). It is there to sober you up, not as a stopping rule.
- **Segments kept apart.** Every number is per segment. The last section pools them, so you can see what one blended number would have told you.
- **A report page with history.** `reports/response` is rewritten on each run, and its headline (leaders, P(best), verdicts, reply rate) is patched into metadata, so `pages.metadataHistory` shows how the conclusions moved over time.

## Run it

```sh
npm run simulate                       # weeks 1 to 4, even split
npm run analyze -- --through 4
npm run analyze -- --through 4 --truth # then look at the answer key
npm run simulate -- --weeks 8          # more even-split history, if you want it
```

## What to look for

- After about 290 sends, almost every comparison reads "can't tell yet" or "leaning". With 12 arms and 2 segments, each cell has between 4 and 18 sends.
- The boutique leader after four weeks is `leader-hired:mandate:linkedin`, on 2 replies from 4 sends. The mid-market leader is `leader-opening:inherit:linkedin`, an arm for vacant roles. `--truth` shows both are wrong. Small samples are not just imprecise; they point the wrong way, which is why the verdict line ("can't tell yet") matters more than the order of the table.
- The marginal rows (by channel, by angle, by signal) pool more sends and so tighten faster. "LinkedIn beats email in the mid-market" gets to "leaning" long before any single arm does. Use marginals to steer while the arms are still noisy.
- The sample-size line asks for hundreds or thousands of sends per arm to separate close rates. That is the honest cost of A/B testing at outbound volume, and the reason 04 uses a bandit instead.

## Trade-offs

- **The truth is made up.** The rates are chosen to make a point (pooled numbers mislead; vacant roles reply least). Real reply rates drift with season, list quality and saturation, and you never see the table.
- **A prior is an opinion.** Beta(1, 9) says "most cold messages get about 10%". It stops an untried arm from looking like a 50% winner, at the price of pulling small samples towards 10%. Use your own historical rate.
- **Replies are not meetings.** If you can label positive replies, analyse those; the same code works on any yes/no outcome.
- **When not to use it:** if you send a few dozen messages a month, these intervals will stay wide all year. Read the replies, talk to the people who answered, and change one thing at a time.
