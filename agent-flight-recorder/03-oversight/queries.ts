// The oversight questions, as metadata queries over `agent-run` records.
// Each one has a CLI twin, so you can ask the same thing from a shell.

import type { MetadataFilter } from "coconut-sdk";

export interface NamedQuery {
  title: string;
  filters: MetadataFilter[];
  /** The same query with the coco CLI. */
  cli: string;
}

export function oversightQueries(space: string, today: string, weekStart: string, weekEnd: string) {
  const cli = (...f: string[]) => `npx coco records list ${space} agent-run ${f.map((x) => `--filter '${x}'`).join(" ")}`;
  return {
    week: {
      title: "Runs this week",
      filters: [
        { key: "started", op: "gte", value: `${weekStart}T00:00:00Z` },
        { key: "started", op: "lt", value: `${weekEnd}T00:00:00Z` },
      ],
      cli: cli(`started>=${weekStart}T00:00:00Z`, `started<${weekEnd}T00:00:00Z`),
    },
    gate: {
      title: "Hit the approval gate",
      filters: [{ key: "approval", op: "in", value: ["approved", "denied", "modified"] }],
      cli: cli("approval!=none"),
    },
    overridden: {
      title: "Overridden by a person",
      filters: [{ key: "human-override", op: "eq", value: true }],
      cli: cli("human-override=true"),
    },
    failed: {
      title: "Failed",
      filters: [{ key: "outcome", op: "eq", value: "failed" }],
      cli: cli("outcome=failed"),
    },
    pastRetention: {
      title: "Past their retention date",
      filters: [{ key: "retention-until", op: "lt", value: today }],
      cli: cli(`retention-until<${today}`),
    },
  } satisfies Record<string, NamedQuery>;
}

/** Monday to Monday (UTC) around a date, plus its ISO week label, e.g. 2026-W51. */
export function isoWeek(date: string): { label: string; start: string; end: string } {
  const d = new Date(`${date}T00:00:00Z`);
  const day = (d.getUTCDay() + 6) % 7; // Monday = 0
  const start = new Date(d.getTime() - day * 86_400_000);
  const end = new Date(start.getTime() + 7 * 86_400_000);
  // ISO week number: the week with the year's first Thursday is week 1.
  const thursday = new Date(start.getTime() + 3 * 86_400_000);
  const jan1 = Date.UTC(thursday.getUTCFullYear(), 0, 1);
  const week = Math.floor((thursday.getTime() - jan1) / (7 * 86_400_000)) + 1;
  const iso = (x: Date) => x.toISOString().slice(0, 10);
  return { label: `${thursday.getUTCFullYear()}-W${String(week).padStart(2, "0")}`, start: iso(start), end: iso(end) };
}
