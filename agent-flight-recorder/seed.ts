// Prepares a Coconut space for the workshop. Safe to re-run: it writes only
// what is missing or changed.
//
//   npm run seed
//
// 1. The `agent-run` record type (a template with a metadata schema).
// 2. The concierge policy page, at prompt v1, if it is not there yet.
// 3. Six older run records from earlier in 2026, so exercise 03 has history to
//    report on, including runs past their retention date. All synthetic.

import { AGENT_RUN_TEMPLATE, addDays, renderRunPage, type RunRecord } from "./02-flight-recorder/record.js";
import { AGENT } from "./shared/agent.js";
import { coco, SPACE } from "./shared/env.js";
import { exists, upsertIfChanged } from "./shared/pages.js";
import { applyPolicy, POLICY_PATH, RETENTION_DAYS } from "./shared/policy.js";

const client = coco();
console.log(`Seeding "${SPACE}"...\n`);

const template = await upsertIfChanged(client, `${SPACE}/${AGENT_RUN_TEMPLATE.path}`, {
  title: AGENT_RUN_TEMPLATE.title,
  frontmatter: AGENT_RUN_TEMPLATE.frontmatter,
  content: AGENT_RUN_TEMPLATE.content,
  note: "Seeded by agent-flight-recorder",
});
console.log(`  record type  ${AGENT_RUN_TEMPLATE.path} (v${template.version}${template.changed ? ", written" : ", unchanged"})`);

if (await exists(client, `${SPACE}/${POLICY_PATH}`)) {
  console.log(`  policy       ${POLICY_PATH} exists, left as is (npm run policy -- v1 resets it)`);
} else {
  const policy = await applyPolicy(client, SPACE, "v1");
  console.log(`  policy       ${POLICY_PATH} (v${policy.version}, prompt v1)`);
}

// Older runs. Content capture was off back then, so there is no flight data to replay.
const HISTORY: Array<{ id: string; started: string; outcome: "completed" | "failed"; approval: RunRecord["metadata"]["approval"]; tools: string[] }> = [
  { id: "0a1f00d5eaf00d000000000000000001", started: "2026-02-03T09:12:00Z", outcome: "completed", approval: "none", tools: ["check_availability"] },
  { id: "0a1f00d5eaf00d000000000000000002", started: "2026-03-11T14:40:00Z", outcome: "completed", approval: "approved", tools: ["refund_booking"] },
  { id: "0a1f00d5eaf00d000000000000000003", started: "2026-04-22T18:05:00Z", outcome: "failed", approval: "none", tools: ["book_hammock"] },
  { id: "0a1f00d5eaf00d000000000000000004", started: "2026-06-30T08:30:00Z", outcome: "completed", approval: "denied", tools: ["refund_booking"] },
  { id: "0a1f00d5eaf00d000000000000000005", started: "2026-08-14T11:00:00Z", outcome: "completed", approval: "modified", tools: ["refund_booking"] },
  { id: "0a1f00d5eaf00d000000000000000006", started: "2026-11-02T16:20:00Z", outcome: "completed", approval: "none", tools: ["check_availability", "book_hammock"] },
];

let created = 0;
for (const h of HISTORY) {
  const path = `runs/${h.started.slice(0, 10)}/${h.id}`;
  if (await exists(client, `${SPACE}/${path}`)) continue;
  const record: RunRecord = {
    path,
    title: [`Run ${h.started.slice(0, 10)} (seeded)`, h.outcome, h.approval !== "none" ? `refund ${h.approval}` : ""].filter(Boolean).join(" · "),
    tree: "(seeded example: a synthetic run from before the workshop, no spans kept)",
    flight: {
      toolCalls: h.tools.map((name) => ({ name, status: h.outcome === "failed" ? ("error" as const) : ("ok" as const) })),
      ...(h.approval !== "none"
        ? { approval: { decision: h.approval, approver: "front-desk", requestedEur: 100, approvedEur: h.approval === "denied" ? 0 : h.approval === "modified" ? 60 : 100 } }
        : {}),
    },
    metadata: {
      agent: AGENT.name,
      "agent-version": "0.9.0",
      model: "claude-opus-5-5",
      provider: "anthropic",
      "prompt-version": "v1",
      "policy-path": POLICY_PATH,
      "policy-version": 1,
      "tokens-in": 1200,
      "tokens-out": 90,
      "tool-calls": h.tools.length,
      tools: h.tools,
      outcome: h.outcome,
      approval: h.approval,
      "human-override": h.approval === "denied" || h.approval === "modified",
      started: h.started,
      "duration-ms": 2400,
      "retention-until": addDays(h.started, RETENTION_DAYS),
      "trace-id": h.id,
      "content-captured": false,
      redactions: 0,
    },
  };
  await client.records.create(SPACE, AGENT_RUN_TEMPLATE.name, {
    path,
    title: record.title,
    content: renderRunPage(record),
    metadata: { ...record.metadata },
    note: "Seeded by agent-flight-recorder",
  });
  created++;
}
console.log(`  history      ${created} older run record(s) created, ${HISTORY.length - created} already there`);
console.log(`\nDone. Next: npm run instrument -- --mock, then npm run record -- --mock --capture-content`);
