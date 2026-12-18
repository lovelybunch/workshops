// Seeds the space: four record types, fourteen synthetic accounts, their raw
// observations, and an outreach playbook with an even allocation.
//
//   npm run seed                      # safe to re-run: only changes are written
//   npm run seed -- --reset-playbook  # put the playbook back to week 0

import { syncRecord, syncTemplates, log } from "../shared/coconut.js";
import { FRAMING, segmentFor } from "../shared/catalog.js";
import { SPACE, TODAY } from "../shared/env.js";
import { seedPlaybook } from "../shared/playbook.js";
import { ACCOUNTS, OBSERVATIONS, accountBySlug, observedAt } from "../shared/world.js";

console.log(`Seeding "${SPACE}" (today is ${TODAY})\n`);

await syncTemplates();

for (const a of ACCOUNTS) {
  const segment = segmentFor(a.headcount);
  const { page, metadataChanged } = await syncRecord(`accounts/${a.slug}`, "account", {
    title: a.name,
    content: `# ${a.name}\n\n${a.blurb}\n\n- Industry: ${a.industry}\n- Headcount: ${a.headcount}\n- Site: https://${a.domain}\n`,
    metadata: { segment, headcount: a.headcount, industry: a.industry, fit: a.fit, domain: a.domain, framing: FRAMING[segment] },
  });
  log("account", page, metadataChanged.length ? `metadata: ${metadataChanged.join(", ")}` : "");
}

for (const o of OBSERVATIONS) {
  const account = accountBySlug(o.account);
  const { page } = await syncRecord(`observations/${o.id}`, "observation", {
    title: `${account.name}: ${o.sourceType} (${o.claimedKind})`,
    content: [
      `# ${account.name}: ${o.sourceType}`,
      "",
      `Collected as **${o.claimedKind}**. Not a signal until 01's verifier says so.`,
      "",
      "```text",
      o.text,
      "```",
      "",
      `- Author: ${o.author}`,
      `- Source: ${o.sourceUrl ?? "(none recorded)"}`,
      `- Published: ${observedAt(o) ?? "(no date recorded)"}`,
      "",
    ].join("\n"),
    metadata: {
      account: o.account,
      "claimed-kind": o.claimedKind,
      "observed-at": observedAt(o),
      "source-url": o.sourceUrl,
      "source-type": o.sourceType,
      author: o.author,
    },
  });
  log("observation", page);
}

const playbook = await seedPlaybook(process.argv.includes("--reset-playbook"));
log("playbook", playbook);

console.log(`\nDone: ${ACCOUNTS.length} accounts, ${OBSERVATIONS.length} observations. Next: npm run verify`);
