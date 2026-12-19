#!/usr/bin/env node
// Builds transcripts.js for the storyboard's terminal scenes from the raw
// transcripts in transcripts/ (one file per command, captured from a real
// run of the workshop against the Box stand-in and a local Coconut).
//
//   node build.mjs
//
// Nothing here writes output text: every "out" row is a line copied from a
// transcript. Rows marked "gap" stand for lines left out, and say how many.
// The only edits to the raw files were made when they were copied in: the
// home directory became "~" and the absolute path of the node binary became
// "node".

import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const HERE = fileURLToPath(new URL(".", import.meta.url));
const raw = (name) => readFileSync(`${HERE}transcripts/${name}.txt`, "utf8").replace(/\n$/, "").split("\n");

const cmd = (cwd, text) => ({ c: "cmd", cwd, t: text.replace(/^\$ /, "") });
const out = (t) => ({ c: "out", t });
const hl = (t) => ({ c: "hl", t });
const gap = (n, what) => ({ c: "gap", t: `${n} line${n === 1 ? "" : "s"} not shown: ${what}` });

/** The one line of `lines` that matches `re`; throws when it is not exactly one. */
function one(lines, re) {
  const found = lines.filter((line) => re.test(line));
  if (found.length !== 1) throw new Error(`expected one line for ${re}, found ${found.length}`);
  return found[0];
}
/** Index of the first line matching `re`. */
function at(lines, re, from = 0) {
  const index = lines.findIndex((line, i) => i >= from && re.test(line));
  if (index < 0) throw new Error(`no line for ${re}`);
  return index;
}

const scenes = {};

// ---- shot 3: the plan and its cost, before any model is called -----------------
{
  const validate = raw("a1-validate");
  const dry = raw("a2-dry");
  const inventory = at(dry, /^🧠 inventory/);
  const wouldLand = at(dry, /^🗺️/);
  const done = at(dry, /^🧪 Dry run ok/);
  scenes.plan = [
    cmd("02-two-pass", validate[0]),
    ...validate.slice(1, 3).map(out),
    hl(validate[3]),
    cmd("02-two-pass", dry[0]),
    gap(inventory - 1, "the 10 files read from the folder, and the target space"),
    ...dry.slice(inventory, wouldLand - 1).map((line) => (/^🧠/.test(line) ? hl(line) : out(line))),
    out(dry[wouldLand]),
    gap(done - wouldLand - 2, "the 15 pages this run would land"),
    hl(dry[done]),
  ];
}

// ---- shot 4: two passes over the drive ----------------------------------------
{
  const run = raw("a3-run");
  const inventory = at(run, /^🧠 inventory/);
  const closeRead = at(run, /^🧠 close-read/);
  const digest = at(run, /^🧠 digest/);
  const receipt = at(run, /^🧾 Manifest/);
  const done = at(run, /^🎉 Done/);
  const tagged = run.slice(inventory + 1, closeRead - 2); // the ten ✅ lines
  const crew = tagged.findIndex((line) => /Crew Emergency Contacts/.test(line));
  scenes.run = [
    cmd("02-two-pass", run[0]),
    gap(inventory - 1, "the 10 files read from the folder, and the target space"),
    hl(run[inventory]),
    ...tagged.slice(0, crew + 1).map(out),
    gap(tagged.length - crew - 1, "the other files, tagged the same way"),
    hl(one(run, /select: 4 of 10/)),
    out(""),
    hl(run[closeRead]),
    ...run.slice(closeRead + 1, digest - 2).map(out),
    hl(one(run, /select: 9 of 10/)),
    out(""),
    hl(run[digest]),
    ...run.slice(digest + 1, receipt - 1).map(out),
    gap(done - receipt - 1, "the manifest, the change report, the map and the receipt"),
    hl(run[done]),
  ];
}

// ---- shot 5: typed records -----------------------------------------------------
{
  const template = raw("b1-template");
  const run = raw("b4-run");
  const select = at(run, /select: 3 of 10/);
  const record = at(run, /^🧠 contract-record/);
  const receipt = at(run, /^🧾 Manifest/);
  const done = at(run, /^🎉 Done/);
  scenes.records = [
    cmd("03-typed-records", template[0]),
    out(template[1]),
    cmd("03-typed-records", run[0]),
    gap(select - 1, "sources, target space, and the inventory of all 10 files"),
    hl(run[select]),
    out(""),
    hl(run[record]),
    ...run.slice(record + 1, receipt - 1).map((line) => (/🥥 created/.test(line) ? hl(line) : out(line))),
    gap(done - receipt - 1, "the manifest, the change report and the receipt"),
    hl(run[done]),
  ];
}

// ---- shot 9: a query, no model -------------------------------------------------
{
  const renewals = raw("b6-renewals");
  const notice = raw("b7-notice");
  const query = (lines) => {
    const start = at(lines, /^\$ coco query/);
    return [
      cmd(".", lines[0]),
      gap(start - 1, "npm's echo of the script it runs"),
      hl(lines[start]),
      ...lines.slice(start + 1).map(out),
    ];
  };
  scenes.renewals = [...query(renewals), out(""), ...query(notice)];
}

// ---- shot 12: the drive changed ------------------------------------------------
{
  const changes = raw("c2-changes");
  const run = raw("c3-run");
  const header = at(changes, /^🐚 beachcomb/);
  const flagged = at(run, /🏷️/);
  const inventory = at(run, /^🧠 inventory/);
  const record = at(run, /^🧠 contract-record/);
  const receipt = at(run, /^🧾 Manifest/);
  const done = at(run, /^🎉 Done/);
  const reused = run.slice(inventory + 1, record).filter((line) => /♻️/.test(line)).length;
  scenes.changes = [
    cmd("04-incremental", changes[0]),
    gap(header - 1, "the folder being listed and read again"),
    ...changes.slice(header, header + 2).map(out),
    hl(changes[header + 2]),
    ...changes.slice(header + 3).map(out),
    cmd("04-incremental", run[0]),
    gap(flagged - 1, "sources and target space"),
    hl(run[flagged]),
    out(""),
    out(run[inventory]),
    gap(reused, "files unchanged since the last run, reused"),
    ...run.slice(inventory + 1, record).filter((line) => /✅/.test(line)).map(out),
    out(""),
    out(run[record]),
    ...run.slice(record + 1, receipt - 1).map(out),
    gap(done - receipt - 1, "the manifest, the change report and the receipt"),
    hl(run[done]),
  ];
}

// ---- the pipeline file shown beside the plan (02-two-pass/beachcomb.yml) -------
const yml = readFileSync(`${HERE}../../02-two-pass/beachcomb.yml`, "utf8").split("\n");
const sources = at(yml, /^  sources:/);
const models = at(yml, /^  models:/);
const stages = at(yml, /^stages:/);
const pipeline = [
  ...yml.slice(sources, models - 1).map((t, i) => ({ n: sources + 1 + i, t })),
  { n: null, t: "" },
  ...yml
    .slice(stages)
    .map((t, i) => ({ n: stages + 1 + i, t }))
    .filter(({ t }) => /^stages:|^  - name:|^    (over|model|select|head|output):/.test(t)),
];

writeFileSync(
  `${HERE}transcripts.js`,
  `// Generated by build.mjs from transcripts/*.txt and 02-two-pass/beachcomb.yml. Do not edit.\n` +
    `window.TRANSCRIPTS = ${JSON.stringify(scenes, null, 1)};\n` +
    `window.PIPELINE_FILE = ${JSON.stringify(pipeline, null, 1)};\n`,
);
for (const [name, rows] of Object.entries(scenes)) console.log(name, rows.length, "rows");
console.log("pipeline file", pipeline.length, "rows");
