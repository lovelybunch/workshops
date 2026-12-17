// The outreach playbook: one page in Coconut that people read and the loop
// updates. The prose rules never change; the allocation table and the
// metadata (leaders, shares, week) move every week, and `pages.versions`
// plus `pages.metadataHistory` show how it evolved.
//
// Writes go through `pages.update` with `expectedVersion` (sent as If-Match),
// so a teammate's edit made between our read and our write is never
// silently overwritten: we get CocoVersionConflictError, re-read, and
// re-apply our change on top of theirs.

import { CocoVersionConflictError } from "coconut-sdk";
import { ALL_ARMS, ANGLES, FRAMING, SEGMENTS, type Arm, type Segment } from "./catalog.js";
import { maybeGet, patchChanged, syncPage } from "./coconut.js";
import { at, coco } from "./env.js";
import { pct, type Posterior } from "./stats.js";

export const PLAYBOOK_PATH = "playbook/outreach";
const TITLE = "Outreach playbook";

export interface ArmView {
  arm: Arm;
  share: number;
  post?: Posterior;
  pBest?: number;
}

export interface PlaybookState {
  /** The last week of results this playbook reflects (0 = no data yet). */
  week: number;
  sends: number;
  /** Share of next week's drafts per arm, per segment. */
  allocation: Record<Segment, ArmView[]>;
}

export function evenPlaybook(): PlaybookState {
  const even = (): ArmView[] => ALL_ARMS.map((arm) => ({ arm, share: 1 / ALL_ARMS.length }));
  return { week: 0, sends: 0, allocation: { boutique: even(), "mid-market": even() } };
}

const RULES = `## Rules the loop never changes

1. **A signal is evidence the prospect has the problem now.** Firmographics (size, funding, growth) decide fit, never priority.
2. **Verify before it counts.** Live source, date inside the window, and the text really names the signal. Never invent a date, a person or a link.
3. **Fewer, stronger targets.** Stacked signals beat single ones. Near misses are kept, with the reason, not padded into the list.
4. **Size decides the voice.** Boutique firms get the partner voice (outcomes, peer to peer). Mid-market firms get the practitioner voice (how it works, for the person with the mandate).
5. **Drafts only.** A human approves every message. Nothing is sent automatically.
6. **The first message after a connect has no ask.** No question, no meeting request. Earn the second message.
7. **Reply rate is the outcome.** Segments are measured separately. A difference is real when the numbers say so, not when it looks good on Friday.`;

function anglesTable(): string {
  return ["| Angle | What it says |", "| --- | --- |", ...Object.entries(ANGLES).map(([k, v]) => `| \`${k}\` | ${v} |`)].join("\n");
}

function allocationTable(segment: Segment, views: ArmView[]): string {
  const rows = [...views]
    .sort((a, b) => b.share - a.share || a.arm.localeCompare(b.arm))
    .map((v) => {
      const post = v.post ? `${pct(v.post.mean)} [${pct(v.post.lo)}, ${pct(v.post.hi)}]` : "no data";
      const sends = v.post ? `${v.post.replies}/${v.post.sends}` : "0/0";
      const pBest = v.pBest === undefined ? "" : pct(v.pBest, 0);
      return `| \`${v.arm}\` | ${pct(v.share, 0)} | ${sends} | ${post} | ${pBest} |`;
    });
  return [
    `### ${segment} (${FRAMING[segment]} voice)`,
    "",
    "| Arm (signal:angle:channel) | Share of drafts | Replies/sends | Reply rate, 95% interval | P(best) |",
    "| --- | --- | --- | --- | --- |",
    ...rows,
  ].join("\n");
}

const NOTES_HEADING = "## Team notes";

/** The team's own section survives every automated rewrite. */
export function teamNotes(content: string): string {
  const i = content.indexOf(NOTES_HEADING);
  if (i < 0) return "_Add notes for the team here. The weekly loop keeps this section as it is._";
  return content.slice(i + NOTES_HEADING.length).trim();
}

export function renderPlaybook(state: PlaybookState, notes: string): string {
  const header =
    state.week === 0
      ? "No results yet: every arm gets an even share until the replies come in."
      : `Reflects ${state.sends} sends through week ${state.week}. Shares below are next week's draft allocation (Thompson sampling, with an exploration floor).`;
  return [
    `# ${TITLE}`,
    "",
    header,
    "",
    RULES,
    "",
    "## Angles",
    "",
    anglesTable(),
    "",
    `## Allocation for week ${state.week + 1}`,
    "",
    ...SEGMENTS.flatMap((s) => [allocationTable(s, state.allocation[s]), ""]),
    NOTES_HEADING,
    "",
    notes,
  ].join("\n");
}

/** Machine-readable copy of the allocation, for queries and metadata history. */
export function playbookMetadata(state: PlaybookState): Record<string, unknown> {
  const meta: Record<string, unknown> = { week: state.week, sends: state.sends };
  for (const s of SEGMENTS) {
    const views = state.allocation[s];
    meta[`allocation-${s}`] = Object.fromEntries(views.map((v) => [v.arm, Math.round(v.share * 1000) / 1000]));
    const leader = [...views].sort((a, b) => (b.pBest ?? 0) - (a.pBest ?? 0))[0];
    meta[`leader-${s}`] = leader?.pBest === undefined ? null : leader.arm;
    meta[`p-best-${s}`] = leader?.pBest === undefined ? null : Math.round(leader.pBest * 100) / 100;
  }
  return meta;
}

/** Read the allocation back from the page's metadata (what 02 uses). */
export async function readAllocation(): Promise<Record<Segment, Partial<Record<Arm, number>>> | null> {
  const page = await maybeGet(PLAYBOOK_PATH);
  if (!page) return null;
  const { metadata } = await coco().pages.getMetadata(at(PLAYBOOK_PATH));
  return {
    boutique: (metadata["allocation-boutique"] ?? {}) as Partial<Record<Arm, number>>,
    "mid-market": (metadata["allocation-mid-market"] ?? {}) as Partial<Record<Arm, number>>,
  };
}

/** Create the playbook if it is missing (or reset it). */
export async function seedPlaybook(reset = false) {
  const existing = await maybeGet(PLAYBOOK_PATH);
  if (existing && !reset) return { path: existing.path, version: existing.version, changed: false };
  const state = evenPlaybook();
  const written = await syncPage(PLAYBOOK_PATH, {
    title: TITLE,
    content: renderPlaybook(state, existing ? teamNotes(existing.content) : teamNotes("")),
    note: reset ? "Reset to an even allocation" : "Seeded with an even allocation",
  });
  await patchChanged(PLAYBOOK_PATH, playbookMetadata(state));
  return written;
}

export interface WriteOutcome {
  version: number;
  attempts: number;
  conflicts: number;
}

/**
 * Versioned write: read, render on top of the current page, write with
 * If-Match. On a conflict, re-read and try again (up to `maxAttempts`).
 * `beforeWrite` runs between the read and the write; 04 uses it to stage
 * a teammate's edit so you can watch the conflict happen.
 */
export async function writePlaybook(
  state: PlaybookState,
  options: { note: string; maxAttempts?: number; beforeWrite?: (readVersion: number) => Promise<void> },
): Promise<WriteOutcome> {
  const maxAttempts = options.maxAttempts ?? 3;
  let conflicts = 0;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const current = await coco().pages.get(at(PLAYBOOK_PATH));
    const content = renderPlaybook(state, teamNotes(current.content));
    if (attempt === 1 && options.beforeWrite) await options.beforeWrite(current.version);
    try {
      const written = await coco().pages.update(at(PLAYBOOK_PATH), {
        title: TITLE,
        content,
        expectedVersion: current.version,
        note: options.note,
      });
      await patchChanged(PLAYBOOK_PATH, playbookMetadata(state));
      return { version: written.version, attempts: attempt, conflicts };
    } catch (err) {
      if (!(err instanceof CocoVersionConflictError)) throw err;
      conflicts++;
      console.log(`    ⚠ playbook changed since v${current.version} (someone else wrote it). Re-reading and re-applying.`);
    }
  }
  throw new Error(`Gave up writing the playbook after ${maxAttempts} conflicting attempts.`);
}
