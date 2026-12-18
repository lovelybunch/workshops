// Scores every account from its verified signals, writes the score into the
// account's metadata, then asks Coconut for today's top accounts with a
// typed-records query.
//
//   npm run score

import { SIGNALS, type SignalKindId } from "../shared/catalog.js";
import { patchChanged } from "../shared/coconut.js";
import { SPACE, TODAY, coco } from "../shared/env.js";
import { scoreAccount, type VerifiedSignal } from "./scoring.js";

const client = coco();

// 1. Verified signals only. Near misses never touch a score.
const signals = await client.records.query(SPACE, "signal", {
  filters: [{ key: "verified", op: "eq", value: true }],
  limit: 500,
});
const byAccount = new Map<string, VerifiedSignal[]>();
for (const s of signals.items) {
  const m = s.metadata ?? {};
  const list = byAccount.get(String(m.account)) ?? [];
  list.push({ kind: m.kind as SignalKindId, observedAt: String(m["observed-at"]), namedOwner: (m["named-owner"] as string) ?? null });
  byAccount.set(String(m.account), list);
}

// 2. Score every account (accounts with nothing verified go back to zero).
const accounts = await client.records.query(SPACE, "account", { limit: 500 });
console.log(`Scoring ${accounts.items.length} accounts from ${signals.items.length} verified signals (today is ${TODAY})\n`);
for (const a of accounts.items) {
  const slug = a.path.split("/").pop()!;
  const fit = (a.metadata?.fit ?? "ok") as "strong" | "ok" | "poor";
  const s = scoreAccount(byAccount.get(slug) ?? [], fit);
  const changed = await patchChanged(`accounts/${slug}`, {
    "signal-score": s.score,
    "signal-count": s.count,
    "signal-kinds": s.kinds,
    "has-owner": s.hasOwner,
    priority: s.priority,
    "scored-at": TODAY,
  });
  const kinds = s.kinds.map((k) => `${k}(t${SIGNALS[k].tier})`).join(" + ") || "-";
  console.log(
    `  ${slug.padEnd(20)} ${String(s.score).padStart(5)}  ${s.priority.padEnd(4)} ${fit.padEnd(6)} ${s.hasOwner ? "owner " : "vacant"}  ${kinds}` +
      (changed.length ? "" : "  (unchanged)"),
  );
}

// 3. Today's list, straight from Coconut. This is the query a dashboard or
//    another agent would run: typed records, filtered and ordered by metadata.
const filters = [
  { key: "signal-score", op: "gt" as const, value: 0 },
  { key: "fit", op: "neq" as const, value: "poor" },
  { key: "priority", op: "in" as const, value: ["A", "B"] },
];
const top = await client.records.query(SPACE, "account", { filters, orderBy: "signal-score", order: "desc", limit: 10 });
console.log(`\nToday's top accounts: records.query("${SPACE}", "account", ${JSON.stringify({ filters, orderBy: "signal-score", order: "desc" })})\n`);
console.log("  #  Account               Score  Pri  Segment     Voice         Signals");
top.items.forEach((item, i) => {
  const m = item.metadata ?? {};
  console.log(
    `  ${i + 1}  ${item.title.padEnd(21)} ${String(m["signal-score"]).padStart(5)}  ${String(m.priority).padEnd(4)} ${String(m.segment).padEnd(11)} ${String(m.framing).padEnd(13)} ${(m["signal-kinds"] as string[]).join(" + ")}`,
  );
});
console.log("\nNext: npm run draft");
