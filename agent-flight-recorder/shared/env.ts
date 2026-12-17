// One place for configuration: Coconut, Claude, and the rehearsal switch.

import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import Anthropic from "@anthropic-ai/sdk";
import { CocoClient } from "coconut-sdk";

// Pick up agent-flight-recorder/.env if there is one. Variables already set in
// the shell win, so `COCO_SPACE=reef npm run record` still works.
const ENV_FILE = fileURLToPath(new URL("../.env", import.meta.url));
if (existsSync(ENV_FILE)) process.loadEnvFile(ENV_FILE);

/** The Coconut space the flight recorder writes to and the reports read from. */
export const SPACE = process.env.COCO_SPACE ?? "hammock-hotel";

/** The concierge's model. Effort is set per request in shared/model.ts. */
export const MODEL = process.env.CONCIERGE_MODEL ?? "claude-opus-5-5";

/** `--mock` or REHEARSAL=1: a deterministic stand-in for Claude. No key, no network, no cost. */
export const REHEARSAL = process.argv.includes("--mock") || process.env.REHEARSAL === "1";

/** Opt-in content capture: prompts, replies and tool arguments on spans. Off by default. */
export const CAPTURE_CONTENT =
  process.argv.includes("--capture-content") || process.env.CAPTURE_CONTENT === "1";

export function hasFlag(flag: string): boolean {
  return process.argv.includes(flag);
}

/** The value after `--name`, e.g. `--as-of 2026-12-17`. */
export function flagValue(name: string): string | undefined {
  const i = process.argv.indexOf(name);
  return i >= 0 ? process.argv[i + 1] : undefined;
}

/** A coconut-sdk client. Fails early, with a hint, when the connection is not configured. */
export function coco(): CocoClient {
  const baseUrl = process.env.COCO_BASE_URL;
  const apiKey = process.env.COCO_API_KEY;
  if (!baseUrl || !apiKey) {
    throw new Error(
      "Set COCO_BASE_URL and COCO_API_KEY (copy .env.example to .env). Run `npm run preflight` to check.",
    );
  }
  return new CocoClient({ baseUrl, apiKey, orgSlug: process.env.COCO_ORG_SLUG });
}

/**
 * The Claude client. The zero-argument form resolves credentials itself
 * (ANTHROPIC_API_KEY, or a profile from `ant auth login`). Content capture
 * maps onto the SDK's own span setting, so one switch governs every span.
 */
export function claude(captureContent: boolean): Anthropic {
  return new Anthropic({
    openTelemetry: { traces: { contentMode: captureContent ? "content" : "metadata_only" } },
  });
}

/**
 * Request fields every Claude call shares. `fallbacks: "default"` lets the API
 * re-run a request a safety classifier declined on a fallback model, inside the
 * same call. It needs the beta endpoint and the header below.
 */
export const CLAUDE_DEFAULTS: Pick<
  Anthropic.Beta.Messages.MessageCreateParamsNonStreaming,
  "model" | "betas" | "fallbacks"
> = {
  model: MODEL,
  betas: ["server-side-fallback-2026-07-01"],
  fallbacks: "default",
};

/** Today as YYYY-MM-DD (UTC), or `--as-of` when given, so reports are reproducible. */
export function today(): string {
  return flagValue("--as-of") ?? new Date().toISOString().slice(0, 10);
}
