// Drafts outreach for today's top accounts, using the playbook in Coconut.
//
//   npm run draft
//
// Per account: pick the strongest outreach signal (signal decides priority),
// the voice from its size (size decides framing), and the arm with the
// largest share in the playbook for that segment. Claude writes the draft;
// the rules are checked; the draft lands as a `draft` record with
// status=draft-for-review. A draft a human already approved or rejected is
// never overwritten.

import { ANGLES_FOR, CHANNELS, FRAMING, SIGNALS, armsFor, isOutreachSignal, parseArm, type Arm, type OutreachSignal, type Segment } from "../shared/catalog.js";
import { log, maybeGet, syncRecord } from "../shared/coconut.js";
import { SPACE, TODAY, at, coco, providerLine } from "../shared/env.js";
import { PLAYBOOK_PATH, readAllocation } from "../shared/playbook.js";
import { draftFlags, writeDraft, type DraftBrief, type DraftOut } from "./drafter.js";

const client = coco();
console.log(`Drafting outreach in "${SPACE}". ${providerLine()}\n`);

const playbookPage = await maybeGet(PLAYBOOK_PATH);
const allocation = await readAllocation();
if (!playbookPage || !allocation) {
  console.error("No playbook found. Run `npm run seed` first.");
  process.exit(1);
}

const top = await client.records.query(SPACE, "account", {
  filters: [
    { key: "priority", op: "in", value: ["A", "B"] },
    { key: "fit", op: "neq", value: "poor" },
  ],
  orderBy: "signal-score",
  order: "desc",
  limit: 20,
});
if (!top.items.length) {
  console.error("No A or B accounts. Run `npm run verify` and `npm run score` first.");
  process.exit(1);
}

let written = 0;
for (const account of top.items) {
  const slug = account.path.split("/").pop()!;
  const m = account.metadata ?? {};
  const segment = m.segment as Segment;
  const framing = FRAMING[segment];

  // A human decision is final: leave reviewed drafts alone.
  const existing = await maybeGet(`drafts/${slug}`);
  if (existing) {
    const { metadata } = await client.pages.getMetadata(at(`drafts/${slug}`));
    if (metadata.status !== "draft-for-review") {
      console.log(`  ${slug.padEnd(20)} skipped: already ${metadata.status} by ${metadata.reviewer}`);
      continue;
    }
  }

  // Signal decides priority: the strongest, then freshest, outreach signal.
  const signals = await client.records.query(SPACE, "signal", {
    filters: [
      { key: "account", op: "eq", value: slug },
      { key: "verified", op: "eq", value: true },
    ],
  });
  const usable = signals.items
    .map((s) => s.metadata ?? {})
    .filter((s) => isOutreachSignal(String(s.kind)))
    .sort((a, b) => Number(a.tier) - Number(b.tier) || String(b["observed-at"]).localeCompare(String(a["observed-at"])));
  const chosen = usable[0];
  if (!chosen) {
    console.log(`  ${slug.padEnd(20)} watch list: verified signals, but none we write outreach for yet`);
    continue;
  }
  const signal = chosen.kind as OutreachSignal;
  const namedOwner = (chosen["named-owner"] as string | undefined) ?? null;

  // The playbook decides the arm: largest share in this segment. Ties go to
  // the signal-specific angle, and to LinkedIn when someone is named.
  const arm = chooseArm(signal, allocation[segment], namedOwner !== null);
  const { angle, channel } = parseArm(arm);

  const brief: DraftBrief = {
    accountName: account.title,
    industry: String(m.industry),
    segment,
    framing,
    signal,
    evidence: String(chosen.evidence),
    namedOwner,
    angle,
    channel,
    playbook: playbookPage.content,
  };
  let out: DraftOut = await writeDraft(brief);
  let flags = draftFlags(brief, out);
  if (flags.length) {
    // One retry with the broken rules spelled out; whatever is left is flagged for the human.
    out = await writeDraft({ ...brief, feedback: flags });
    flags = draftFlags(brief, out);
  }

  const content = [
    `# Draft: ${account.title}`,
    "",
    `**Status:** draft for review. Nothing is sent from here.`,
    "",
    `- Arm: \`${arm}\` (${SIGNALS[signal].label}, ${angle} angle, ${channel})`,
    `- Voice: ${framing} (${segment}, ${m.headcount} people)`,
    `- Priority: ${m.priority}, score ${m["signal-score"]} from ${(m["signal-kinds"] as string[]).join(" + ")}`,
    `- To: ${namedOwner ?? "no named owner yet (vacant role): find the hiring manager"}`,
    "",
    `## Message${out.subject ? `: ${out.subject}` : ""}`,
    "",
    "```text",
    out.body,
    "```",
    "",
    "## Evidence",
    "",
    `> ${out.cited_span}`,
    "",
    `Source: ${chosen["source-url"]} (published ${chosen["observed-at"]})`,
    "",
    "## Checks",
    "",
    flags.length ? flags.map((f) => `- ⚠ ${f}`).join("\n") : "- ✅ cites the evidence verbatim, within length, no ask where none is allowed",
    "",
  ].join("\n");

  const { page } = await syncRecord(`drafts/${slug}`, "draft", {
    title: `Draft: ${account.title}`,
    content,
    metadata: {
      account: slug,
      status: "draft-for-review",
      arm,
      signal,
      angle,
      channel,
      framing,
      evidence: out.cited_span,
      flags,
      reviewer: null,
      "reviewed-at": null,
    },
  });
  written++;
  log("draft", page, `${arm} · ${framing}${flags.length ? ` · ⚠ ${flags.length} flag(s)` : ""}`);
}

console.log(`\n${written} drafts waiting for review (${TODAY}). Next: npm run approve`);

function chooseArm(signal: OutreachSignal, shares: Partial<Record<Arm, number>>, named: boolean): Arm {
  const specific = ANGLES_FOR[signal][0];
  const preferredChannel = named ? "linkedin" : "email";
  return [...armsFor(signal)].sort((a, b) => {
    const byShare = (shares[b] ?? 0) - (shares[a] ?? 0);
    if (Math.abs(byShare) > 1e-9) return byShare;
    const pa = parseArm(a);
    const pb = parseArm(b);
    const byAngle = Number(pb.angle === specific) - Number(pa.angle === specific);
    if (byAngle) return byAngle;
    return Number(pb.channel === preferredChannel) - Number(pa.channel === preferredChannel) || CHANNELS.indexOf(pa.channel) - CHANNELS.indexOf(pb.channel);
  })[0]!;
}
