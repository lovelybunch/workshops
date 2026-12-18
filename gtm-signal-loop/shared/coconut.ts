// Coconut helpers: the record types (templates) and two idempotent writers.
//
// Why the writers: every script here is meant to be re-run. `pages.upsert`
// always adds a revision, and `patchMetadata` always adds a history event, so
// a naive re-run buries the interesting history under no-op writes. These
// helpers compare first and only write what changed.

import { CocoNotFoundError, type PageWriteResult } from "coconut-sdk";
import { ALL_ARMS, ANGLES, CHANNELS, OUTREACH_SIGNALS, SEGMENTS } from "./catalog.js";
import { at, coco } from "./env.js";

const NOTE = "gtm-signal-loop";

// --- Record types --------------------------------------------------------------

/** A template is a page at `templates/<name>` whose frontmatter declares a schema. */
export interface TemplateDef {
  name: string;
  title: string;
  description: string;
  defaultPathPrefix: string;
  fields: Array<{
    key: string;
    type: "string" | "text" | "number" | "boolean" | "date" | "select" | "list" | "url";
    options?: readonly string[];
    required?: boolean;
    description?: string;
  }>;
  content: string;
}

export const TEMPLATES: TemplateDef[] = [
  {
    name: "account",
    title: "Account",
    description: "A company we might write to. Firmographics from the seed; signal scores from 01.",
    defaultPathPrefix: "accounts",
    fields: [
      { key: "segment", type: "select", options: SEGMENTS, required: true },
      { key: "headcount", type: "number", required: true },
      { key: "industry", type: "string" },
      { key: "fit", type: "select", options: ["strong", "ok", "poor"], required: true, description: "Firmographic fit. A gate, not a priority." },
      { key: "domain", type: "string" },
      { key: "framing", type: "select", options: ["partner", "practitioner"], description: "Voice for outreach, decided by size." },
      { key: "signal-score", type: "number", description: "Stacked, freshness-weighted score from verified signals." },
      { key: "signal-count", type: "number" },
      { key: "signal-kinds", type: "list" },
      { key: "has-owner", type: "boolean", description: "A named person owns the problem." },
      { key: "priority", type: "select", options: ["A", "B", "C", "none"] },
      { key: "scored-at", type: "date" },
    ],
    content: "# {Account}\n\n## Notes\n",
  },
  {
    name: "observation",
    title: "Observation",
    description: "Raw material: a job post, a post or a news item, exactly as collected. Not yet a signal.",
    defaultPathPrefix: "observations",
    fields: [
      { key: "account", type: "string", required: true },
      { key: "claimed-kind", type: "string", required: true, description: "What the collector thinks it is." },
      { key: "observed-at", type: "date" },
      { key: "source-url", type: "url" },
      { key: "source-type", type: "select", options: ["job-post", "post", "news"] },
      { key: "author", type: "string" },
    ],
    content: "# {Observation}\n",
  },
  {
    name: "signal",
    title: "Signal",
    description: "An observation after verification. verified=false records are near misses, kept with the reason.",
    defaultPathPrefix: "signals",
    fields: [
      { key: "account", type: "string", required: true },
      { key: "kind", type: "string", required: true },
      { key: "tier", type: "number" },
      { key: "observed-at", type: "date" },
      { key: "source-url", type: "url" },
      { key: "window-days", type: "number" },
      { key: "verified", type: "boolean", required: true },
      { key: "evidence", type: "text", description: "The exact span that shows the signal, quoted from the source." },
      { key: "named-owner", type: "string" },
      { key: "rejected-by", type: "string", description: "Which check failed (near misses only)." },
      { key: "reason", type: "text" },
      { key: "checked-at", type: "date" },
    ],
    content: "# {Signal}\n",
  },
  {
    name: "draft",
    title: "Outreach draft",
    description: "A message written for a human to review. Nothing here is ever sent automatically.",
    defaultPathPrefix: "drafts",
    fields: [
      { key: "account", type: "string", required: true },
      { key: "status", type: "select", options: ["draft-for-review", "approved", "rejected", "sent"], required: true },
      { key: "arm", type: "select", options: ALL_ARMS },
      { key: "signal", type: "select", options: OUTREACH_SIGNALS },
      { key: "angle", type: "select", options: Object.keys(ANGLES) },
      { key: "channel", type: "select", options: CHANNELS },
      { key: "framing", type: "select", options: ["partner", "practitioner"] },
      { key: "evidence", type: "text" },
      { key: "flags", type: "list" },
      { key: "reviewer", type: "string" },
      { key: "reviewed-at", type: "date" },
      { key: "review-note", type: "text" },
    ],
    content: "# {Draft}\n",
  },
];

/** Write (or refresh) every record type. */
export async function syncTemplates(): Promise<void> {
  for (const t of TEMPLATES) {
    const r = await syncPage(`templates/${t.name}`, {
      title: t.title,
      frontmatter: {
        description: t.description,
        defaultPathPrefix: t.defaultPathPrefix,
        metadataSchema: {
          fields: t.fields.map((f) => ({ ...f, ...(f.options ? { options: [...f.options] } : {}) })),
        },
      },
      content: t.content,
    });
    log("record type", r);
  }
}

// --- Idempotent writers --------------------------------------------------------

export interface SyncResult extends PageWriteResult {
  changed: boolean;
}

/**
 * Create or update a page, but only if its title, frontmatter or content
 * would change. Template and metadata apply on creation only (that is how
 * the API treats them); use `patchChanged` for metadata after that.
 */
export async function syncPage(
  path: string,
  page: {
    title: string;
    content: string;
    frontmatter?: Record<string, unknown>;
    template?: string;
    metadata?: Record<string, unknown>;
    note?: string;
  },
): Promise<SyncResult> {
  const full = at(path);
  try {
    const current = await coco().pages.get(full);
    const same =
      current.title === page.title &&
      current.content.trim() === page.content.trim() &&
      (page.frontmatter === undefined || sameJson(pick(current.frontmatter, Object.keys(page.frontmatter)), page.frontmatter));
    if (same) return { path: current.path, version: current.version, changed: false };
    const written = await coco().pages.update(full, {
      title: page.title,
      content: page.content,
      ...(page.frontmatter ? { frontmatter: page.frontmatter } : {}),
      expectedVersion: current.version,
      note: page.note ?? NOTE,
    });
    return { ...written, changed: true };
  } catch (err) {
    if (!(err instanceof CocoNotFoundError)) throw err;
    const written = await coco().pages.create(full, {
      title: page.title,
      content: page.content,
      ...(page.frontmatter ? { frontmatter: page.frontmatter } : {}),
      ...(page.template ? { template: page.template } : {}),
      ...(page.metadata ? { metadata: page.metadata } : {}),
      note: page.note ?? NOTE,
    });
    return { ...written, changed: true };
  }
}

/**
 * Set only the metadata keys whose values differ. Metadata patches write no
 * page revision, but each one is an event in `pages.metadataHistory`, so
 * skipping no-ops keeps that history meaningful. `null` deletes a key.
 */
export async function patchChanged(path: string, desired: Record<string, unknown>): Promise<string[]> {
  const full = at(path);
  const { metadata } = await coco().pages.getMetadata(full);
  const set: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(desired)) {
    const now = metadata[k];
    if (v === null || v === undefined) {
      if (now !== undefined && now !== null) set[k] = null;
    } else if (!sameJson(now, v)) {
      set[k] = v;
    }
  }
  if (Object.keys(set).length) await coco().pages.patchMetadata(full, { set });
  return Object.keys(set);
}

/** A record: the page plus its metadata, both idempotent. */
export async function syncRecord(
  path: string,
  template: string,
  page: { title: string; content: string; metadata: Record<string, unknown> },
): Promise<{ page: SyncResult; metadataChanged: string[] }> {
  const clean = Object.fromEntries(Object.entries(page.metadata).filter(([, v]) => v !== null && v !== undefined));
  const written = await syncPage(path, { title: page.title, content: page.content, template, metadata: clean });
  const metadataChanged = await patchChanged(path, page.metadata);
  return { page: written, metadataChanged };
}

/** Read a page if it exists. */
export async function maybeGet(path: string) {
  try {
    return await coco().pages.get(at(path));
  } catch (err) {
    if (err instanceof CocoNotFoundError) return null;
    throw err;
  }
}

export function log(kind: string, r: SyncResult, extra = ""): void {
  const what = r.changed ? `v${r.version}` : `v${r.version}, unchanged`;
  console.log(`  ${kind.padEnd(12)} ${r.path} (${what})${extra ? `  ${extra}` : ""}`);
}

export function sameJson(a: unknown, b: unknown): boolean {
  return JSON.stringify(canonical(a)) === JSON.stringify(canonical(b));
}

function canonical(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(canonical);
  if (v && typeof v === "object") {
    return Object.fromEntries(
      Object.entries(v as Record<string, unknown>)
        .sort(([x], [y]) => x.localeCompare(y))
        .map(([k, x]) => [k, canonical(x)]),
    );
  }
  return v;
}

function pick(obj: Record<string, unknown>, keys: string[]): Record<string, unknown> {
  return Object.fromEntries(keys.map((k) => [k, obj[k]]));
}

