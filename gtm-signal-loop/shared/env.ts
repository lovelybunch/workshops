// One place for configuration: where Coconut is, which space, which models,
// whether Claude is real or rehearsed, and what "today" is.

import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import Anthropic from "@anthropic-ai/sdk";
import { CocoClient } from "coconut-sdk";

// Pick up gtm-signal-loop/.env if there is one. Shell variables win.
const ENV_FILE = fileURLToPath(new URL("../.env", import.meta.url));
if (existsSync(ENV_FILE)) process.loadEnvFile(ENV_FILE);

/** The Coconut space every exercise reads and writes. */
export const SPACE = process.env.COCO_SPACE ?? "signal-lagoon";

/** Where Coconut is and who we are. The default URL is the coco CLI's default. */
export const COCO = {
  baseUrl: process.env.COCO_BASE_URL ?? "http://localhost:8787",
  apiKey: process.env.COCO_API_KEY ?? "replace-with-your-key",
  orgSlug: process.env.COCO_ORG_SLUG,
};

let client: CocoClient | undefined;
/** A shared coconut-sdk client. */
export function coco(): CocoClient {
  client ??= new CocoClient(COCO);
  return client;
}

/** `space/path` for a path relative to the space. */
export function at(path: string): string {
  return `${SPACE}/${path}`;
}

/**
 * "Today", fixed so that freshness windows and the simulator give the same
 * answer on every run. Change it to watch signals age out of their windows.
 */
export const TODAY = process.env.GSL_TODAY ?? "2026-12-14";

/** Seed for everything random: the reply simulator and Thompson sampling. */
export const SEED = process.env.GSL_SEED ?? "lagoon";

/** Who approves drafts in exercise 02. */
export const REVIEWER = process.env.GSL_REVIEWER ?? "you";

/**
 * Rehearsal mode: a deterministic offline stand-in for Claude, so the whole
 * loop runs without a key. Set REHEARSAL=1 or pass --mock.
 */
export const REHEARSAL = process.env.REHEARSAL === "1" || process.argv.includes("--mock");

/** The judge in 01 answers one narrow question many times: a small model is enough. */
export const JUDGE_MODEL = process.env.GSL_JUDGE_MODEL ?? "claude-haiku-5-5";

/** Drafting in 02 is the step a prospect reads: use the strongest model. */
export const DRAFT_MODEL = process.env.GSL_DRAFT_MODEL ?? "claude-opus-5-5";

/**
 * The Claude client. The zero-argument constructor resolves credentials
 * itself: ANTHROPIC_API_KEY, or a profile from `ant auth login`.
 */
export function claude(): Anthropic {
  return new Anthropic();
}

/**
 * Request fields for the drafting call. `fallbacks: "default"` re-runs a
 * request on a fallback model inside the same call if a safety classifier
 * declines it, instead of the step just stopping. It needs the beta endpoint
 * (`client.beta.messages`) and the header below.
 */
export const DRAFT_DEFAULTS: Pick<
  Anthropic.Beta.Messages.MessageCreateParamsNonStreaming,
  "model" | "betas" | "fallbacks"
> = {
  model: DRAFT_MODEL,
  betas: ["server-side-fallback-2026-07-01"],
  fallbacks: "default",
};

/** Request fields for the judge. The small model has no server-side fallback. */
export const JUDGE_DEFAULTS: Pick<Anthropic.Beta.Messages.MessageCreateParamsNonStreaming, "model"> = {
  model: JUDGE_MODEL,
};

/** Wraps a failed Claude call with the two ways forward. */
export function claudeFailed(err: unknown): Error {
  const first = (err instanceof Error ? err.message : String(err)).split("\n")[0];
  return new Error(
    `Claude call failed: ${first}\n` +
      "Sign in with `ant auth login` or set ANTHROPIC_API_KEY, or rehearse offline with REHEARSAL=1.",
    { cause: err },
  );
}

/** One line saying which provider this run uses. */
export function providerLine(): string {
  return REHEARSAL
    ? "Claude: rehearsal mock (deterministic, offline)"
    : `Claude: judge ${JUDGE_MODEL}, drafts ${DRAFT_MODEL}`;
}

/** Whole days from `date` (YYYY-MM-DD) to TODAY. Positive means in the past. */
export function daysAgo(date: string, today = TODAY): number {
  return Math.round((Date.parse(`${today}T00:00:00Z`) - Date.parse(`${date}T00:00:00Z`)) / 86_400_000);
}

/** The date `days` before TODAY, as YYYY-MM-DD. */
export function dateDaysAgo(days: number, today = TODAY): string {
  return new Date(Date.parse(`${today}T00:00:00Z`) - days * 86_400_000).toISOString().slice(0, 10);
}
