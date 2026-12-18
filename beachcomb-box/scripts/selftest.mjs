#!/usr/bin/env node
// Offline checks: no Box, no model keys, no Coconut. Runs the stand-in
// server, the parrot and two whole pipelines in --local mode over the
// committed drive, and checks what comes out.
//
//   npm run selftest

import { spawn, spawnSync } from "node:child_process";
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StdioClientTransport } from "@modelcontextprotocol/sdk/client/stdio.js";
import { extractText } from "beachcomb/dist/extract.js";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const DRIVE = join(ROOT, "box-lagoon", "drive");
let failures = 0;
const check = (ok, label, detail = "") => {
  console.log(`${ok ? "  ✓" : "  ✗"} ${label}${ok || !detail ? "" : `: ${detail}`}`);
  if (!ok) failures += 1;
};

// ---- the synthetic drive -------------------------------------------------------
console.log("== drive");
const EXPECTED = {
  "Reef Runner Logistics - Master Services Agreement - DRAFT v2.docx": "Renewal Date: 28 February 2027",
  "Reef Runner Logistics - Master Services Agreement - SIGNED.pdf": "Renewal Date: 15 March 2027",
  "Coconut Crate Supply - Supply Agreement - SIGNED.docx": "Renewal Date: 31 January 2027",
  "Palm Shade Cold Storage - Warehouse Lease - SIGNED.pdf": "Renewal Date: 30 June 2028",
  "Certificate of Insurance - Reef Runner Logistics 2026.pdf": "15 January 2027",
  "Invoices FY2026.xlsx": "PSC-1117",
  "2026-11-20 Vendor Sync Notes.md": "14 January 2027",
  "Q4 Vendor Review.pptx": "[slide 3]",
  "Freight Lanes and Rates.csv": "rate_usd_per_pallet",
  "Crew Emergency Contacts.docx": "Pineapple Lane",
};
for (const [name, needle] of Object.entries(EXPECTED)) {
  const text = await extractText(name, readFileSync(join(DRIVE, name)));
  check(text.includes(needle), `${name} extracts with "${needle}"`);
}

// ---- the stand-in Box server ---------------------------------------------------
console.log("\n== box-lagoon/server.mjs");
async function lagoon(fn) {
  const client = new Client({ name: "selftest", version: "0.1.0" });
  await client.connect(
    new StdioClientTransport({ command: process.execPath, args: [join(ROOT, "box-lagoon", "server.mjs"), DRIVE], stderr: "ignore" }),
  );
  try {
    return await fn(async (name, args) => {
      const result = await client.callTool({ name, arguments: args });
      return { error: result.isError, payload: result.isError ? result.content[0].text : JSON.parse(result.content[0].text) };
    });
  } finally {
    await client.close();
  }
}
const listing = await lagoon(async (call) => {
  const entries = [];
  let marker;
  let pages = 0;
  do {
    const { payload } = await call("list_folder_content_by_folder_id", { folder_id: "0", limit: 100, ...(marker ? { marker } : {}) });
    entries.push(...payload.entries);
    marker = payload.next_marker;
    pages += 1;
  } while (marker && pages < 10);
  const file = entries.find((entry) => entry.name === "Invoices FY2026.xlsx");
  const content = await call("get_file_content", { file_id: file.id });
  const missing = await call("get_file_content", { file_id: "999" });
  const folder = await call("get_file_content", { file_id: entries.find((entry) => entry.type === "folder").id });
  const search = await call("search_files_keyword", { query: "pier 9" });
  return { entries, pages, content, missing, folder, search };
});
check(listing.pages === 3, "listing pages through next_marker (3 pages of at most 4)", `${listing.pages} pages`);
check(listing.entries.filter((e) => e.type === "file").length === 10, "10 files listed");
check(listing.entries.some((e) => e.type === "folder" && e.name === "Archive"), "the Archive folder is listed as a folder");
check(listing.content.payload.content?.includes("| INV-RR-2026-11 |"), "get_file_content returns a spreadsheet as text");
check(listing.missing.error && listing.missing.payload.startsWith("not_found"), "unknown file ID is a tool error");
check(listing.folder.error, "reading a folder as a file is a tool error");
check(listing.search.payload.entries.length === 3, "search_files_keyword finds the three files that name Pier 9", String(listing.search.payload.entries.length));
const again = await lagoon((call) => call("list_folder_content_by_folder_id", { folder_id: "0" }));
check(again.payload.entries[1].id === listing.entries[1].id, "IDs are stable between connections");

// ---- the parrot ----------------------------------------------------------------
console.log("\n== box-lagoon/parrot.mjs");
const port = 18000 + Math.floor(Math.random() * 2000);
const parrot = spawn(process.execPath, [join(ROOT, "box-lagoon", "parrot.mjs"), String(port)], { stdio: "ignore" });
const ask = async (task, name) => {
  const text = await extractText(name, readFileSync(join(DRIVE, name)));
  const prompt = `<!-- task: ${task} -->\n<document name="${name}.md">\n${text}\n</document>`;
  for (let tries = 0; ; tries += 1) {
    try {
      const response = await fetch(`http://127.0.0.1:${port}/v1/chat/completions`, {
        method: "POST",
        body: JSON.stringify({ model: "parrot", messages: [{ role: "user", content: prompt }] }),
      });
      return JSON.parse((await response.json()).choices[0].message.content);
    } catch (error) {
      if (tries > 30) throw error;
      await new Promise((resolve) => setTimeout(resolve, 100));
    }
  }
};
try {
  const crew = await ask("inventory", "Crew Emergency Contacts.docx");
  check(crew.personalData === true && crew.documentType === "personnel-record", "crew contacts are tagged as personal data");
  const draft = await ask("inventory", "Reef Runner Logistics - Master Services Agreement - DRAFT v2.docx");
  check(draft.documentType === "contract" && draft.draft && !draft.signedContract, "the draft is a contract but not a signed one");
  const [record] = await ask("contract-record", "Reef Runner Logistics - Master Services Agreement - SIGNED.pdf");
  check(
    record["renewal-date"] === "2027-03-15" && record["notice-by"] === "2027-01-14" && record["annual-value"] === 176500,
    "the signed Reef Runner record has the signed terms",
    JSON.stringify(record).slice(0, 200),
  );
} finally {
  parrot.kill();
}

// ---- whole pipelines, offline -------------------------------------------------------
console.log("\n== pipelines (--local, committed drive)");
const env = { ...process.env, LAGOON_DRIVE: DRIVE };
const comb = (cwd, args) =>
  spawnSync(process.execPath, [join(ROOT, "lagoon.mjs"), ...args], { cwd, env, encoding: "utf8" });
for (const dir of ["01-rehearsal", "02-two-pass", "03-typed-records"]) {
  const result = comb(join(ROOT, dir), ["validate", "beachcomb.yml"]);
  check(result.status === 0, `${dir}/beachcomb.yml is valid`, result.stdout + result.stderr);
}

const scratch = mkdtempSync(join(tmpdir(), "beachcomb-box-"));
const lastRun = (dir) => join(dir, readdirSync(dir).filter((name) => name.startsWith("run-")).sort().pop());
try {
  const two = join(scratch, "two");
  let result = comb(join(ROOT, "02-two-pass"), ["run", "beachcomb.yml", "-e", "parrot", "--local", "--quiet", "--set", `logging.dir=${two}`]);
  check(result.status === 0, "02 runs end to end with the parrot", result.stderr.slice(-400));
  if (result.status === 0) {
    const run = lastRun(two);
    const digest = readdirSync(join(run, "prompts", "digest")).map((f) => readFileSync(join(run, "prompts", "digest", f), "utf8")).join("");
    check(!digest.includes("Pineapple Lane") && !digest.includes("555 0101"), "the digest prompt never sees the personal data");
    check(digest.includes("Invoices FY2026.xlsx"), "the digest prompt sees the other files");
    check(readdirSync(join(run, "pages", "mango-freight", "contracts")).length === 4, "4 contracts close-read (draft included)");
    const page = readFileSync(join(run, "pages", "mango-freight", "drive-digest.md"), "utf8");
    check(page.includes("28 February 2027") && page.includes("15 March 2027"), "the digest calls out the draft versus the signed date");
  }

  const three = join(scratch, "three");
  result = comb(join(ROOT, "03-typed-records"), ["run", "beachcomb.yml", "-e", "parrot", "--local", "--quiet", "--set", `logging.dir=${three}`]);
  check(result.status === 0, "03 runs end to end with the parrot", result.stderr.slice(-400));
  if (result.status === 0) {
    const pages = join(lastRun(three), "pages", "vendor-contracts");
    const records = readdirSync(pages).sort();
    check(
      JSON.stringify(records) === JSON.stringify(["coconut-crate-supply.md", "palm-shade-cold-storage.md", "reef-runner-logistics.md"]),
      "03 writes one vendor-contract record per signed contract",
      records.join(", "),
    );
    const reef = readFileSync(join(pages, "reef-runner-logistics.md"), "utf8");
    check(/renewal-date: "?2027-03-15/.test(reef) && /template: vendor-contract/.test(reef), "the Reef Runner record carries the signed Renewal Date");

    result = comb(join(ROOT, "03-typed-records"), ["run", "beachcomb.yml", "-e", "parrot", "--local", "--json", "--quiet", "--set", `logging.dir=${three}`]);
    const summary = JSON.parse(result.stdout || "{}");
    const calls = (summary.stages ?? []).reduce((sum, stage) => sum + stage.calls, 0);
    const reused = (summary.stages ?? []).reduce((sum, stage) => sum + stage.reused, 0);
    check(result.status === 0 && calls === 0 && reused === 13, "a second run reuses all 13 units (0 model calls)", `calls=${calls} reused=${reused}`);
  }
} finally {
  rmSync(scratch, { recursive: true, force: true });
}

// ---- no secrets in the repo --------------------------------------------------------
console.log("\n== hygiene");
const tracked = spawnSync("git", ["ls-files", "-co", "--exclude-standard"], { cwd: ROOT, encoding: "utf8" }).stdout.split("\n").filter(Boolean);
const textFiles = tracked.filter((f) => /\.(md|mjs|yml|json|py|txt|example)$/.test(f) && !f.endsWith("package-lock.json"));
// Built from pieces so this file does not match itself.
const SECRET = new RegExp(["coco_[A-Za-z0-9]{20,}", "sk-ant-[A-Za-z0-9]", "localhost" + ":8787"].join("|"));
const leaks = textFiles.filter((f) => SECRET.test(readFileSync(join(ROOT, f), "utf8")));
check(leaks.length === 0, "no keys or local API URLs in the workshop files", leaks.join(", "));
for (const dir of ["01-rehearsal", "02-two-pass", "03-typed-records"]) {
  const yml = readFileSync(join(ROOT, dir, "beachcomb.yml"), "utf8");
  const envRefs = yml.split("\n").filter((line) => line.includes("$env"));
  check(envRefs.length === 1 && envRefs[0].includes("Authorization"), `${dir}: $env appears only in the Authorization header`);
}

console.log(failures ? `\n${failures} check(s) failed.` : "\nAll checks passed.");
process.exit(failures ? 1 : 0);
