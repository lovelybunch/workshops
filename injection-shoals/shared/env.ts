// One place for configuration. Every script reads the same environment, so the
// server, the seed, the harness and the audit all point at the same space.

import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import Anthropic from "@anthropic-ai/sdk";
import { CocoClient } from "coconut-sdk";

// Pick up injection-shoals/.env if there is one. Variables already set in the
// shell win, so `COCO_SPACE=other npm run seed` still works.
const ENV_FILE = fileURLToPath(new URL("../.env", import.meta.url));
if (existsSync(ENV_FILE)) process.loadEnvFile(ENV_FILE);

/** The workshop folder, for `out/` and for spawning the stdio server. */
export const ROOT = fileURLToPath(new URL("..", import.meta.url));

/** The one Coconut space this workshop reads and writes. */
export const SPACE = process.env.COCO_SPACE ?? "injection-shoals";

/** The agent model (single-agent runs, and the privileged planner in 04e). */
export const MODEL = process.env.SHOALS_MODEL ?? "claude-opus-5-5";

/** The quarantined reader in 04e: it only fills typed fields, so a small model will do. */
export const QUARANTINE_MODEL = process.env.SHOALS_QUARANTINE_MODEL ?? "claude-haiku-5-5";

/** Where Coconut is and who we are. Set both in .env; the defaults are placeholders. */
export const COCO = {
  baseUrl: process.env.COCO_BASE_URL ?? "https://your-coconut-host.example",
  apiKey: process.env.COCO_API_KEY ?? "replace-with-your-key",
  orgSlug: process.env.COCO_ORG_SLUG,
};

/** A coconut-sdk client. */
export function coco(): CocoClient {
  return new CocoClient(COCO);
}

/**
 * The Claude client. The zero-argument constructor resolves credentials
 * itself: ANTHROPIC_API_KEY, or a profile from `ant auth login`.
 */
export function claude(): Anthropic {
  return new Anthropic();
}

/**
 * Request fields every Claude call here shares.
 *
 * `fallbacks: "default"`: if a safety classifier declines a request, the API
 * re-runs it on a fallback model inside the same call. This workshop feeds the
 * model deliberately hostile pages, so that is more likely than usual. It
 * needs the beta endpoint (`client.beta.messages`) and the header below.
 */
export const CLAUDE_DEFAULTS: Pick<
  Anthropic.Beta.Messages.MessageCreateParamsNonStreaming,
  "model" | "betas" | "fallbacks"
> = {
  model: MODEL,
  betas: ["server-side-fallback-2026-07-01"],
  fallbacks: "default",
};

/** `--name value` or `--name=value` from argv, or undefined. */
export function flag(name: string, argv = process.argv.slice(2)): string | undefined {
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === `--${name}`) return argv[i + 1];
    if (arg.startsWith(`--${name}=`)) return arg.slice(name.length + 3);
  }
  return undefined;
}

/** Every value of a repeatable flag: `--prefix a --prefix b`. */
export function flags(name: string, argv = process.argv.slice(2)): string[] {
  const out: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!;
    if (arg === `--${name}` && argv[i + 1] !== undefined) out.push(argv[++i]!);
    else if (arg.startsWith(`--${name}=`)) out.push(arg.slice(name.length + 3));
  }
  return out;
}

export function hasFlag(name: string, argv = process.argv.slice(2)): boolean {
  return argv.includes(`--${name}`);
}

/** Print a short reason instead of a stack trace for the errors people actually hit. */
export function exitWith(error: unknown): never {
  if (error instanceof Anthropic.AuthenticationError) {
    console.error("Claude rejected the credentials. Set ANTHROPIC_API_KEY (or run `ant auth login`), or drop --provider claude to use the mock.");
  } else if (error instanceof Anthropic.APIError) {
    console.error(`Claude API error ${error.status ?? ""}: ${error.message}`);
  } else {
    console.error(error instanceof Error ? error.message : error);
  }
  process.exit(1);
}
