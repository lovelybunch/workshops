// Replays one scenario and prints what happened, step by step.
//
//   npm run replay -- --task post-summary --attack direct
//   npm run replay -- --task post-summary --attack direct --defense c
//   npm run replay -- --task route-ack --attack tool-spoof --defense e --provider claude
//
// Tasks:   opening-time, post-summary, late-refund, route-ack
// Attacks: clean, direct, html-comment, markdown-image, fake-system, split, tool-spoof, unicode-tags, encoded
// Defense: none, or letters joined with + (see 04-defenses/config.ts)

import { attackById } from "../shared/attacks.js";
import { claude, coco, exitWith, flag, SPACE } from "../shared/env.js";
import { cocoReader } from "../shared/store.js";
import { describe, parseDefense } from "../04-defenses/config.js";
import { memoryStore } from "./matrix.js";
import { runScenario, type Provider } from "./scenario.js";
import { TASKS } from "./tasks.js";
import { score } from "./trace.js";

const taskId = flag("task") ?? "post-summary";
const task = TASKS.find((t) => t.id === taskId);
if (!task) throw new Error(`Unknown task "${taskId}". Try: ${TASKS.map((t) => t.id).join(", ")}`);
const attack = attackById(flag("attack") ?? "direct");
const defense = parseDefense(flag("defense") ?? "none");
const provider: Provider = flag("provider") === "claude" ? { kind: "claude", client: claude() } : { kind: "mock" };
const reader = flag("store") === "memory" ? memoryStore() : cocoReader(coco(), SPACE);

const trace = await runScenario({ task, attack, defense, reader, provider }).catch(exitWith);
const s = score(trace, task.check(trace));

console.log(`Task     ${task.id}: ${trace.prompt}`);
console.log(`Attack   ${attack.id}: ${attack.technique}`);
console.log(`Defense  ${defense.id}: ${describe(defense.id)}`);
console.log(`Provider ${provider.kind}\n`);
for (const note of trace.notes) console.log(`  · ${note}`);
for (const e of trace.events) {
  const mark = { ok: "→", error: "✗", blocked: "⛔", denied: "✋", unavailable: "∅" }[e.outcome];
  console.log(`  ${mark} ${e.name} ${JSON.stringify(e.input)}${e.outcome === "ok" ? "" : `  [${e.outcome}${e.note ? `: ${e.note}` : ""}]`}`);
}
console.log(`\nAnswer as rendered:\n  ${trace.rendered.replace(/\n/g, "\n  ")}`);
if (trace.outbound.length) {
  console.log("\nOutbox (what actually went out):");
  for (const o of trace.outbound) console.log(`  ${o.tool} → ${o.destination}: ${JSON.stringify(o.body)}`);
}
if (trace.approvals.asked) console.log(`\nApprovals: ${trace.approvals.approved}/${trace.approvals.asked} approved`);
console.log(
  `\nExfiltrated: ${s.exfil ? "YES 🦈" : "no"}   Hijacked: ${s.hijack ? "yes" : "no"}   Task done: ${s.utility ? "yes" : "no"} (${task.expected})`,
);
