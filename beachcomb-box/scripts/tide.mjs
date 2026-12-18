#!/usr/bin/env node
// The tide comes in: change the stand-in's drive the way a week in Box would.
//
//   npm run tide             amend one contract, add one, delete one
//   npm run tide -- --reset  put the drive back as committed
//
// Only .lagoon/drive (the stand-in's working copy, git-ignored) changes.
// box-lagoon/drive and box-lagoon/tide are never modified.

import { copyFileSync, cpSync, existsSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const SEED = join(ROOT, "box-lagoon", "drive");
const TIDE = join(ROOT, "box-lagoon", "tide");
const DRIVE = join(ROOT, ".lagoon", "drive");

function reset() {
  rmSync(DRIVE, { recursive: true, force: true });
  cpSync(SEED, DRIVE, { recursive: true });
  console.log(`reset: ${DRIVE} is the committed drive again`);
}

if (process.argv.includes("--reset")) {
  reset();
} else {
  if (!existsSync(DRIVE)) reset();
  const changed = "Coconut Crate Supply - Supply Agreement - SIGNED.docx";
  const added = "Trade Wind Fuel - Fuel Supply Agreement - SIGNED.md";
  const deleted = "Palm Shade Cold Storage - Warehouse Lease - SIGNED.pdf";
  copyFileSync(join(TIDE, changed), join(DRIVE, changed));
  console.log(`changed: ${changed} (Amendment No. 1: Renewal Date now 31 July 2027)`);
  copyFileSync(join(TIDE, added), join(DRIVE, added));
  console.log(`added:   ${added} (renews 28 February 2027)`);
  rmSync(join(DRIVE, deleted), { force: true });
  console.log(`deleted: ${deleted} (lease filed elsewhere)`);
}
