#!/usr/bin/env node
// Which vendor contracts renew (or need notice) in the next N days? One
// metadata query against the vendor-contract records, no model involved.
//
//   npm run renewals                                  renewal-date in the next 90 days
//   npm run renewals -- --by notice-by --days 30      notice deadlines in the next 30 days
//   npm run renewals -- --as-of 2026-12-17            pin "today" (the drive is dated Dec 2026)
//   npm run renewals -- --space my-space
//
// It prints the coco command it runs, so you can copy it.

import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";

const ENV_FILE = fileURLToPath(new URL("../.env", import.meta.url));
if (existsSync(ENV_FILE)) process.loadEnvFile(ENV_FILE);

const { values } = parseArgs({
  options: {
    days: { type: "string", default: "90" },
    "as-of": { type: "string" },
    by: { type: "string", default: "renewal-date" },
    space: { type: "string", default: process.env.COCO_SPACE ?? "driftwood-box" },
  },
});

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const asOf = values["as-of"] ?? new Date().toISOString().slice(0, 10);
const days = Number(values.days);
if (!DATE.test(asOf) || !Number.isInteger(days) || days < 0 || !["renewal-date", "notice-by"].includes(values.by)) {
  console.error("usage: renewals.mjs [--days N] [--as-of YYYY-MM-DD] [--by renewal-date|notice-by] [--space slug]");
  process.exit(2);
}
const until = new Date(`${asOf}T00:00:00Z`);
until.setUTCDate(until.getUTCDate() + days);
const end = until.toISOString().slice(0, 10);

const args = [
  "query",
  "--space", values.space,
  "--filter", "vendor:exists",
  "--filter", `${values.by}>=${asOf}`,
  "--filter", `${values.by}<=${end}`,
  // Records whose source file has left Box are flagged by beachcomb, not deleted.
  "--filter", "beachcomb-source-status:missing",
  "--order-by", values.by,
];
console.error(`$ coco ${args.map((arg) => (/[\s<>=:]/.test(arg) ? `'${arg}'` : arg)).join(" ")}\n`);
const coco = fileURLToPath(new URL("../node_modules/.bin/coco", import.meta.url));
const result = spawnSync(coco, args, { stdio: "inherit" });
process.exit(result.status ?? 1);
