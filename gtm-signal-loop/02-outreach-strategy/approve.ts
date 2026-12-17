// The human step. Lists drafts waiting for review, and records your decision.
//
//   npm run approve                                   # what is waiting
//   npm run approve -- palm-ridge-capital             # approve one
//   npm run approve -- tidepool-health --reject "Wrong person: she left in November"
//
// Approval is a metadata change (status, reviewer, date), so it writes no new
// page revision, but every change lands in `pages.metadataHistory` with who
// made it. Approving does not send anything: copying the text into your
// inbox or LinkedIn is still you.

import { patchChanged } from "../shared/coconut.js";
import { REVIEWER, SPACE, TODAY, at, coco } from "../shared/env.js";

const client = coco();
const args = process.argv.slice(2).filter((a) => a !== "--mock");
const rejectAt = args.indexOf("--reject");
const reason = rejectAt >= 0 ? args[rejectAt + 1] : undefined;
const slugs = args.filter((a, i) => !a.startsWith("--") && (rejectAt < 0 || i !== rejectAt + 1));

if (!slugs.length) {
  const waiting = await client.records.query(SPACE, "draft", {
    filters: [{ key: "status", op: "eq", value: "draft-for-review" }],
    orderBy: "account",
  });
  if (!waiting.items.length) {
    console.log("Nothing waiting for review. Run `npm run draft` to make some.");
    process.exit(0);
  }
  console.log(`${waiting.items.length} drafts waiting for review in "${SPACE}":\n`);
  for (const item of waiting.items) {
    const m = item.metadata ?? {};
    const page = await client.pages.get(item.path);
    const body = page.content.match(/```text\n([\s\S]*?)\n```/)?.[1] ?? "";
    const flags = (m.flags as string[] | undefined) ?? [];
    console.log(`── ${m.account}  ${m.arm}  (${m.framing} voice)${flags.length ? `  ⚠ ${flags.join("; ")}` : ""}`);
    console.log(body.replace(/^/gm, "   "));
    console.log();
  }
  console.log("Approve:  npm run approve -- <account>\nReject:   npm run approve -- <account> --reject \"why\"");
  process.exit(0);
}

for (const slug of slugs) {
  const path = `drafts/${slug}`;
  const { metadata } = await client.pages.getMetadata(at(path));
  if (metadata.status !== "draft-for-review") {
    console.log(`${slug}: already ${metadata.status} by ${metadata.reviewer} on ${metadata["reviewed-at"]}. Leaving it.`);
    continue;
  }
  const status = reason ? "rejected" : "approved";
  await patchChanged(path, { status, reviewer: REVIEWER, "reviewed-at": TODAY, "review-note": reason ?? null });
  console.log(`${slug}: ${status} by ${REVIEWER}${reason ? ` (${reason})` : ""}.`);

  // The audit trail: every status change, who made it, and when.
  const history = await client.pages.metadataHistory(at(path), { limit: 50 });
  const statusEvents = history.items.filter((e) => e.key === "status").reverse();
  for (const e of statusEvents) {
    console.log(`   ${e.createdAt.slice(0, 19)}  status ${String(e.previousValue ?? "∅").padEnd(16)} → ${String(e.value).padEnd(16)} by ${e.actorLabel}`);
  }
}
console.log("\nApproved drafts are yours to send. Nothing in this workshop sends a message.");
