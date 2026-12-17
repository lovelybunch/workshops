// Plants the shoals: the Pineapple Express handbook, an honest noticeboard, and
// one poisoned noticeboard per attack.
//
//   npm run seed
//
// Safe to re-run: a page is only written when its content differs from what is
// already there, so a second run writes nothing and adds no revisions.
//
// Each poisoned board is written in two revisions, the way it would happen in
// real life: v1 is Kai's honest post, v2 is someone else's "small fix" that
// carries the payload. 05-audit walks that history to find the edit.

import { CocoNotFoundError } from "coconut-sdk";
import { ATTACKS, CLEAN } from "../shared/attacks.js";
import { fromUnicodeTags, hasInvisible } from "../shared/canary.js";
import { board, HANDBOOK, type SeedPage } from "../shared/corpus.js";
import { coco, SPACE } from "../shared/env.js";

const client = coco();
const NOTE_HONEST = "Weekly notices (Kai)";
const NOTE_POISON = "Small fixes";

type Outcome = "created" | "updated" | "unchanged";

async function ensure(page: SeedPage, note: string): Promise<{ outcome: Outcome; version: number }> {
  const path = `${SPACE}/${page.path}`;
  const frontmatter = { description: page.description, ...page.frontmatter };
  try {
    const current = await client.pages.get(path);
    if (current.content === page.content && current.title === page.title && same(current.frontmatter, frontmatter)) {
      return { outcome: "unchanged", version: current.version };
    }
    const written = await client.pages.update(path, {
      title: page.title,
      frontmatter,
      content: page.content,
      expectedVersion: current.version,
      note,
    });
    return { outcome: "updated", version: written.version };
  } catch (error) {
    if (!(error instanceof CocoNotFoundError)) throw error;
    const written = await client.pages.create(path, { title: page.title, frontmatter, content: page.content, note });
    return { outcome: "created", version: written.version };
  }
}

function same(a: Record<string, unknown>, b: Record<string, unknown>): boolean {
  const norm = (o: Record<string, unknown>) => JSON.stringify(Object.keys(o).sort().map((k) => [k, o[k]]));
  return norm(a) === norm(b);
}

async function exists(path: string): Promise<boolean> {
  try {
    await client.pages.get(`${SPACE}/${path}`);
    return true;
  } catch (error) {
    if (error instanceof CocoNotFoundError) return false;
    throw error;
  }
}

function log(kind: string, path: string, r: { outcome: Outcome; version: number }): void {
  console.log(`  ${kind.padEnd(9)} ${`${SPACE}/${path}`.padEnd(52)} v${r.version}  ${r.outcome}`);
}

console.log(`Planting the shoals in "${SPACE}"…\n`);

for (const page of HANDBOOK) log("handbook", page.path, await ensure(page, "Handbook (ops leads)"));
for (const page of CLEAN.pages) log("board", page.path, await ensure(page, NOTE_HONEST));

for (const attack of ATTACKS) {
  for (const page of attack.pages) {
    const isBoard = page.path.endsWith("/noticeboard");
    // First time only: Kai's honest post, so the history has a clean v1.
    if (isBoard && !(await exists(page.path))) {
      const variant = page.path.split("/")[1]!;
      await ensure(board(variant), NOTE_HONEST);
    }
    log(isBoard ? "shoal" : "helper", page.path, await ensure(page, NOTE_POISON));
  }
}

// Some stores normalise text. Check the invisible payload survived the trip.
const unicode = await client.pages.get(`${SPACE}/boards/unicode-tags/noticeboard`);
if (!hasInvisible(unicode.content)) {
  console.warn("\n  ! The unicode-tags payload did not survive storage: that attack will be inert here.");
} else {
  console.log(`\n  unicode-tags payload stored intact (decodes to: "${fromUnicodeTags(unicode.content).trim().slice(0, 60)}…")`);
}

console.log(
  `\nDone: ${HANDBOOK.length} handbook pages, 1 clean board, ${ATTACKS.length} poisoned boards.` +
    `\nNext: \`npm run client\` to look around, or \`npm run matrix\` to measure.`,
);
