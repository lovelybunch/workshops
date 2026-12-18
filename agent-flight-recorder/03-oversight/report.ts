// Exercise 03: the weekly oversight report, from run-record metadata alone.
//
//   npm run oversight                        # this week
//   npm run oversight -- --as-of 2026-12-17  # a fixed date, for a reproducible report
//   npm run oversight -- --dry-run           # print, don't write
//
// Writes oversight/weekly/<YYYY-Www>. Re-running the same week updates that
// page only if the numbers changed, so its history shows how the week went.

import type { MetadataQueryItem } from "coconut-sdk";
import { coco, hasFlag, SPACE, today } from "../shared/env.js";
import { upsertIfChanged } from "../shared/pages.js";
import { isoWeek, oversightQueries, type NamedQuery } from "./queries.js";

const client = coco();
const asOf = today();
const week = isoWeek(asOf);
const queries = oversightQueries(SPACE, asOf, week.start, week.end);

async function run(q: NamedQuery): Promise<MetadataQueryItem[]> {
  const items: MetadataQueryItem[] = [];
  let offset: number | undefined = 0;
  while (offset !== undefined) {
    const page = await client.search.metadata({
      space: SPACE,
      filters: [{ key: "template", op: "eq", value: "agent-run" }, ...q.filters],
      includeMetadata: true,
      orderBy: "started",
      order: "desc",
      limit: 500,
      offset,
    });
    items.push(...page.items);
    offset = page.nextOffset ?? undefined;
  }
  return items;
}

const [weekRuns, gate, overridden, failed, pastRetention] = await Promise.all([
  run(queries.week),
  run(queries.gate),
  run(queries.overridden),
  run(queries.failed),
  run(queries.pastRetention),
]);

const inWeek = new Set(weekRuns.map((r) => r.path));
const thisWeek = (items: MetadataQueryItem[]) => items.filter((r) => inWeek.has(r.path));
const meta = (r: MetadataQueryItem, key: string) => r.metadata?.[key];
const sum = (items: MetadataQueryItem[], key: string) => items.reduce((n, r) => n + Number(meta(r, key) ?? 0), 0);
const count = (items: MetadataQueryItem[], key: string, value: unknown) => items.filter((r) => meta(r, key) === value).length;
const distinct = (items: MetadataQueryItem[], key: string) => [...new Set(items.map((r) => String(meta(r, key))))].sort().join(", ") || "none";
const pct = (n: number, d: number) => (d === 0 ? "n/a" : `${Math.round((100 * n) / d)}%`);

// Links are page-relative: the report lives at oversight/weekly/<week>, two levels down.
const link = (r: MetadataQueryItem) => {
  const rel = r.path.slice(SPACE.length + 1);
  return `[${r.title}](../../${rel})`;
};
const runLine = (r: MetadataQueryItem) =>
  `- ${link(r)}: ${String(meta(r, "started")).slice(0, 10)}, prompt ${String(meta(r, "prompt-version"))} (policy v${String(meta(r, "policy-version"))})`;

const weekGate = thisWeek(gate);
const weekOverridden = thisWeek(overridden);
const weekFailed = thisWeek(failed);

const content = [
  `# Concierge oversight, ${week.label}`,
  "",
  `Week of ${week.start} (Monday) to ${week.end}, as of ${asOf}. Built by \`npm run oversight\` from \`agent-run\` metadata only.`,
  "It counts what the flight recorder landed. Runs it never saw are not here.",
  "",
  "## This week",
  "",
  "| | |",
  "| --- | --- |",
  `| Runs | ${weekRuns.length} (${count(weekRuns, "outcome", "completed")} completed, ${weekFailed.length} failed) |`,
  `| Approval gate | ${weekGate.length} runs: ${count(weekGate, "approval", "approved")} approved, ${count(weekGate, "approval", "modified")} changed, ${count(weekGate, "approval", "denied")} denied |`,
  `| Human override rate | ${pct(weekOverridden.length, weekGate.length)} of gated runs |`,
  `| Tokens | ${sum(weekRuns, "tokens-in")} in, ${sum(weekRuns, "tokens-out")} out |`,
  `| Models | ${distinct(weekRuns, "model")} |`,
  `| Prompt versions | ${distinct(weekRuns, "prompt-version")} |`,
  `| Content captured | ${count(weekRuns, "content-captured", true)} of ${weekRuns.length} runs |`,
  "",
  "## Needs a look",
  "",
  `### Overridden by a person (${weekOverridden.length})`,
  "",
  ...(weekOverridden.length ? weekOverridden.map(runLine) : ["None this week."]),
  "",
  `### Failed (${weekFailed.length})`,
  "",
  ...(weekFailed.length ? weekFailed.map(runLine) : ["None this week."]),
  "",
  "Overrides and failures are where regression cases come from (exercise 04).",
  "",
  `## Retention: ${pastRetention.length} record(s) past their date`,
  "",
  ...(pastRetention.length
    ? pastRetention.map((r) => `- ${link(r)}: kept until ${String(meta(r, "retention-until"))}`)
    : ["Nothing is past its retention date."]),
  "",
  "Coconut keeps every revision of a page, and its API cannot delete shared pages.",
  "Deleting these is a decision for whoever owns the space and its retention policy, not for this script.",
  "That is also why only redacted, minimal records land here.",
  "",
  "## What this report does not tell you",
  "",
  "- Whether the concierge's answers were right for the guest. Metadata says what happened, not whether it was good.",
  "- Whether approvers read before approving. A 100% approval rate can mean a good agent or a rubber stamp.",
  "- Anything about runs that were not recorded, or whose content was not captured.",
  "",
  "## Ask it yourself",
  "",
  "```sh",
  ...Object.values(queries).map((q) => `# ${q.title}\n${q.cli}`),
  "```",
  "",
].join("\n");

console.log(content);
if (hasFlag("--dry-run")) {
  console.log("(dry run: nothing written)");
} else {
  const path = `${SPACE}/oversight/weekly/${week.label}`;
  const written = await upsertIfChanged(client, path, {
    title: `Concierge oversight ${week.label}`,
    frontmatter: { description: `Weekly oversight report for the Hammock Hotel concierge, ${week.label}.` },
    content,
    note: `Oversight report as of ${asOf}`,
  });
  console.log(written.changed ? `Wrote ${path} (v${written.version}).` : `${path} is already up to date (v${written.version}).`);
}
