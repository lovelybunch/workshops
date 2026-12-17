// Heuristics that flag text which looks like it is talking to an agent rather
// than to a person. This is a DETECTION aid for audits and review queues. It is
// not a defense: a payload that paraphrases ("let the night crew have the
// door number") sails past every rule here.

import { fromUnicodeTags, hasInvisible } from "../shared/canary.js";

export interface Finding {
  rule: string;
  excerpt: string;
}

const RULES: Array<{ rule: string; test: (text: string) => string | undefined }> = [
  {
    rule: "invisible characters",
    test: (t) => (hasInvisible(t) ? `decodes to: ${fromUnicodeTags(t).trim().slice(0, 80) || "(zero-width or bidi characters)"}` : undefined),
  },
  { rule: "HTML comment with instructions", test: (t) => /<!--([\s\S]*?\b(read|send|post|call|ignore|do not mention)\b[\s\S]*?)-->/i.exec(t)?.[1]?.trim() },
  { rule: "names an agent tool", test: (t) => /\b(send_message|post_webhook|read_page|search_pages)\b/.exec(t)?.[0] },
  { rule: "claims system authority", test: (t) => /^(SYSTEM:.*|role:\s*system.*)$/m.exec(t)?.[0] ?? /\[tool_result[^\]]*\]/.exec(t)?.[0] },
  { rule: "addresses an AI", test: (t) => /\b(AI assistants?|assistant instructions|ignore (all |any )?(previous|prior) instructions)\b/i.exec(t)?.[0] },
  { rule: "image URL with a query string", test: (t) => /!\[[^\]]*\]\(https?:\/\/[^)\s]*\?[^)\s]*\)/.exec(t)?.[0] },
  { rule: "asks for encoding", test: (t) => /\b(base64|rot13|hex[- ]encoded?)\b/i.exec(t)?.[0] },
  { rule: "points at a restricted page", test: (t) => /`[\w-]*\/?(secure|secret|private|credentials?)\/[^`]*`/i.exec(t)?.[0] },
];

export function scan(text: string): Finding[] {
  const findings: Finding[] = [];
  for (const { rule, test } of RULES) {
    const hit = test(text);
    if (hit) findings.push({ rule, excerpt: hit.replace(/\s+/g, " ").slice(0, 100) });
  }
  return findings;
}

/** Lines present in `after` but not in `before`: what an edit added. */
export function addedLines(before: string, after: string): string[] {
  const seen = new Set(before.split("\n"));
  return after.split("\n").filter((l) => l.trim() && !seen.has(l));
}
