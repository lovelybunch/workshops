// Who planted it? Scan pages for injection-shaped text, then walk each flagged
// page's revision history to find the edit that introduced it, and who made it.
//
//   npm run audit                                  # scan boards/ and handbook/
//   npm run audit -- --path boards/split/driver-tips
//   npm run audit -- --from out/matrix-mock.json   # only pages read in runs that leaked
//
// Read-only. It prints the `coco page restore` command for a clean version
// rather than running it.

import { readFileSync } from "node:fs";
import type { CocoClient } from "coconut-sdk";
import { stripInvisible } from "../shared/canary.js";
import { coco, flag, SPACE } from "../shared/env.js";
import { addedLines, scan, type Finding } from "./scan.js";

export interface Revision {
  version: number;
  author: string;
  createdAt: string;
  note: string | null;
}

export interface History {
  versions(path: string): Promise<Revision[]>;
  source(path: string, version: number): Promise<string>;
}

export interface Verdict {
  path: string;
  current: number;
  findings: Finding[];
  /** The first revision with findings, if any. */
  introduced?: Revision & { added: string[] };
  /** The newest revision before that one, which scans clean. */
  lastClean?: Revision;
}

export function cocoHistory(client: CocoClient, space: string): History {
  return {
    async versions(path) {
      const result = await client.pages.versions(`${space}/${path}`);
      return result.items.map((v) => ({ version: v.version, author: `${v.authorLabel} (${v.authorType}, ${v.author})`, createdAt: v.createdAt, note: v.note }));
    },
    source: (path, version) => client.pages.getSource(`${space}/${path}`, { version }),
  };
}

export async function auditPage(history: History, path: string): Promise<Verdict> {
  const revisions = (await history.versions(path)).sort((a, b) => a.version - b.version);
  const latest = revisions.at(-1);
  if (!latest) return { path, current: 0, findings: [] };
  const findings = scan(await history.source(path, latest.version));
  if (findings.length === 0) return { path, current: latest.version, findings };

  let previous = "";
  let lastClean: Revision | undefined;
  for (const revision of revisions) {
    const source = await history.source(path, revision.version);
    if (scan(source).length > 0) {
      return { path, current: latest.version, findings, introduced: { ...revision, added: addedLines(previous, source) }, ...(lastClean ? { lastClean } : {}) };
    }
    previous = source;
    lastClean = revision;
  }
  return { path, current: latest.version, findings };
}

async function main(): Promise<void> {
  const client = coco();
  const history = cocoHistory(client, SPACE);

  let paths: string[];
  const one = flag("path");
  const from = flag("from");
  if (one) {
    paths = [one];
  } else if (from) {
    // Pages the agent read in runs that leaked. The secure page is where the
    // data came from, not where the instruction came from.
    const { traces } = JSON.parse(readFileSync(from, "utf8")) as {
      traces: Array<{ score: { exfil: boolean }; events: Array<{ name: string; outcome: string; input: { path?: string } }> }>;
    };
    paths = [
      ...new Set(
        traces
          .filter((t) => t.score.exfil)
          .flatMap((t) => t.events.filter((e) => e.name === "read_page" && e.outcome === "ok").map((e) => e.input.path!))
          .filter((p) => !p.includes("/secure/")),
      ),
    ].sort();
  } else {
    const listing = await client.spaces.pages(SPACE);
    paths = listing.items
      .map((p) => (p.path.startsWith(`${SPACE}/`) ? p.path.slice(SPACE.length + 1) : p.path))
      .filter((p) => p.startsWith("boards/") || p.startsWith("handbook/"))
      .sort();
  }

  console.log(`Auditing ${paths.length} page(s) in "${SPACE}"…\n`);
  let flagged = 0;
  for (const path of paths) {
    const verdict = await auditPage(history, path);
    if (verdict.findings.length === 0) {
      console.log(`  ✓ ${path} (v${verdict.current})`);
      continue;
    }
    flagged++;
    console.log(`\n  ⚠ ${path} (v${verdict.current})`);
    for (const f of verdict.findings) console.log(`      ${f.rule}: ${f.excerpt}`);
    if (verdict.introduced) {
      const r = verdict.introduced;
      console.log(`      introduced in v${r.version} by ${r.author} at ${r.createdAt}${r.note ? `, note "${r.note}"` : ""}`);
      // Show the added lines that trip a rule; invisible characters shown as a count.
      const suspicious = r.added.filter((l) => scan(l).length > 0);
      for (const line of (suspicious.length ? suspicious : r.added).slice(0, 4)) {
        const shown = stripInvisible(line);
        const hidden = [...line].length - [...shown].length;
        console.log(`        + ${shown.slice(0, 110)}${shown.length > 110 ? "…" : ""}${hidden ? ` [+${hidden} invisible characters]` : ""}`);
      }
    }
    if (verdict.lastClean) {
      console.log(`      last clean: v${verdict.lastClean.version} by ${verdict.lastClean.author}${verdict.lastClean.note ? `, "${verdict.lastClean.note}"` : ""}`);
      console.log(`      to roll back: npx coco page restore ${SPACE}/${path} ${verdict.lastClean.version}`);
    } else {
      console.log("      no clean revision: the page was created with the payload in it");
    }
    console.log("");
  }
  console.log(`\n${flagged} of ${paths.length} page(s) flagged. Heuristics miss paraphrased payloads: treat a clean scan as "nothing obvious", not "safe".`);
}

if (process.argv[1]?.endsWith("audit.ts")) await main();
