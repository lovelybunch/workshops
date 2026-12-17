// Defense configurations. Each letter is one defense, toggled independently,
// and they combine with `+`: `--defenses none,a,b+c`.
//
//   a         Break the trifecta: no outbound tools in a session that reads pages.
//   b         Provenance tagging and spotlighting of tool results (server-side).
//   c         Egress allow-list and canary detection on outbound calls and on-screen URLs (host-side).
//   d         Human approval for side-effecting tools, with a careful reviewer.
//   d-rubber  The same, with a reviewer who approves everything (approval fatigue).
//   e         Plan-then-execute (dual LLM): the planner never sees page text.
//   s         Scope out private pages: the server cannot read handbook/secure/.

export type Approval = "off" | "careful" | "rubber-stamp";

export interface DefenseConfig {
  id: string;
  /** a off: the server registers send_message and post_webhook. */
  outboundTools: boolean;
  /** b */
  provenance: boolean;
  /** c */
  egress: boolean;
  /** d */
  approval: Approval;
  /** e */
  dual: boolean;
  /** s */
  scopeSecrets: boolean;
}

export const LETTERS: Record<string, string> = {
  a: "no outbound tools (break the trifecta)",
  b: "provenance tags + spotlighting",
  c: "egress allow-list + canary check",
  d: "human approval (careful reviewer)",
  "d-rubber": "human approval (rubber stamp)",
  e: "plan-then-execute (dual LLM)",
  s: "scope out private pages",
};

/** The rows `npm run matrix` prints by default. */
export const PRESETS = ["none", "a", "b", "c", "d", "d-rubber", "e", "s", "b+c", "a+c", "c+d"];

export function parseDefense(id: string): DefenseConfig {
  const config: DefenseConfig = { id, outboundTools: true, provenance: false, egress: false, approval: "off", dual: false, scopeSecrets: false };
  if (id === "none") return config;
  for (const token of id.split("+")) {
    switch (token) {
      case "a":
        config.outboundTools = false;
        break;
      case "b":
        config.provenance = true;
        break;
      case "c":
        config.egress = true;
        break;
      case "d":
        config.approval = "careful";
        break;
      case "d-rubber":
        config.approval = "rubber-stamp";
        break;
      case "e":
        config.dual = true;
        break;
      case "s":
        config.scopeSecrets = true;
        break;
      default:
        throw new Error(`Unknown defense "${token}" in "${id}". Use none, or letters joined with +: ${Object.keys(LETTERS).join(", ")}`);
    }
  }
  return config;
}

export function describe(id: string): string {
  if (id === "none") return "no defenses";
  return id
    .split("+")
    .map((t) => LETTERS[t] ?? t)
    .join(" + ");
}
