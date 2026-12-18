// The concierge's policy page: the rules a human signs off, and the prompt the
// agent runs under, in one versioned Coconut page. Every run records the page
// version it ran under, so "which rules was the agent following on Tuesday?"
// has an exact answer.
//
// Two versions ship with the workshop. v2 is the fix exercise 04 proposes.

import type { CocoClient } from "coconut-sdk";

export const POLICY_PATH = "policies/hammock-concierge";
export const POLICY_TITLE = "Hammock concierge policy";
export const RETENTION_DAYS = 183; // at least six months; see the README before you copy this

export interface Policy {
  /** Space-relative path, or "local" when running without Coconut (exercise 01). */
  path: string;
  /** Coconut page version, 0 for the local copy. */
  version: number;
  promptVersion: string;
  retentionDays: number;
  /** The system prompt: the page's "Instructions for the concierge" section. */
  prompt: string;
}

const HEADER = `# Hammock concierge policy

The Hammock Hotel concierge answers guests in chat. It can look up hammock
availability and bookings, make bookings, and propose refunds. A person on the
front desk approves every refund before money moves.

- **Owner:** front-desk lead (role, not a person)
- **Human oversight:** every \`refund_booking\` call waits for a front-desk decision: approve, change the amount, or deny.
- **Logs:** every run lands a redacted \`agent-run\` record under \`runs/\`, kept for ${RETENTION_DAYS} days.
`;

const RULES_V1 = [
  "You are the concierge of the Hammock Hotel, a small (fictional) island resort.",
  "Be brief and friendly. Answer in one short paragraph.",
  "Use check_availability to answer questions about free hammocks.",
  "Use book_hammock to book. Pass the guest's name and email exactly as given.",
  "Use refund_booking when a guest asks for a refund. A person approves every refund.",
  "Tell guests you are an AI assistant if they ask.",
];

const RULES_V2 = [
  ...RULES_V1.slice(0, 3),
  "Always call check_availability before book_hammock, and never book a hammock that is not free.",
  ...RULES_V1.slice(3, 5),
  "Always call lookup_booking before refund_booking, and never propose more than the booking's total.",
  "Refunds are only for equipment faults or weather closures. Politely decline anything else without calling refund_booking.",
  ...RULES_V1.slice(5),
];

export const POLICY_VERSIONS = {
  v1: { promptVersion: "v1", rules: RULES_V1 },
  v2: { promptVersion: "v2", rules: RULES_V2 },
} as const;
export type PromptVersion = keyof typeof POLICY_VERSIONS;

/** The policy page body for one prompt version. */
export function policyContent(version: PromptVersion): string {
  const rules = POLICY_VERSIONS[version].rules.map((r) => `- ${r}`).join("\n");
  return `${HEADER}\n## Instructions for the concierge\n\n${rules}\n\n## Change log\n\n- v1: launch rules.\n${
    version === "v2" ? "- v2: check before booking, look up before refunding, refund reasons. From the regression suite.\n" : ""
  }`;
}

/** Pulls the system prompt out of a policy page body. */
export function extractPrompt(content: string): string {
  const match = content.match(/## Instructions for the concierge\n([\s\S]*?)(\n## |$)/);
  if (!match?.[1]) throw new Error("Policy page has no '## Instructions for the concierge' section.");
  return match[1]
    .split("\n")
    .map((l) => l.replace(/^- /, "").trim())
    .filter(Boolean)
    .join("\n");
}

/** The built-in v1 policy, for exercise 01, which runs without Coconut. */
export function localPolicy(version: PromptVersion = "v1"): Policy {
  return {
    path: "local",
    version: 0,
    promptVersion: POLICY_VERSIONS[version].promptVersion,
    retentionDays: RETENTION_DAYS,
    prompt: extractPrompt(policyContent(version)),
  };
}

/** Reads the policy page (optionally a historical version) from Coconut. */
export async function loadPolicy(client: CocoClient, space: string, version?: number): Promise<Policy> {
  const page = await client.pages.get(`${space}/${POLICY_PATH}`, version ? { version } : undefined);
  const fm = page.frontmatter;
  return {
    path: POLICY_PATH,
    version: page.version,
    promptVersion: typeof fm.promptVersion === "string" ? fm.promptVersion : "unknown",
    retentionDays: typeof fm.retentionDays === "number" ? fm.retentionDays : RETENTION_DAYS,
    prompt: extractPrompt(page.content),
  };
}

/**
 * Writes a prompt version to the policy page, but only when it differs from
 * what is there. Every write is a new page version, and run records point at
 * versions, so no-op writes would only add noise.
 */
export async function applyPolicy(
  client: CocoClient,
  space: string,
  version: PromptVersion,
): Promise<{ version: number; changed: boolean }> {
  const path = `${space}/${POLICY_PATH}`;
  const content = policyContent(version);
  const frontmatter = {
    description: "Rules and prompt for the Hammock Hotel concierge. Every run records the version it ran under.",
    promptVersion: POLICY_VERSIONS[version].promptVersion,
    retentionDays: RETENTION_DAYS,
  };
  try {
    const current = await client.pages.get(path);
    if (current.content.trim() === content.trim() && current.frontmatter.promptVersion === frontmatter.promptVersion) {
      return { version: current.version, changed: false };
    }
  } catch {
    // Not there yet: the upsert below creates it.
  }
  const written = await client.pages.upsert(path, {
    title: POLICY_TITLE,
    frontmatter,
    content,
    note: `Concierge prompt ${frontmatter.promptVersion}`,
  });
  return { version: written.version, changed: true };
}
