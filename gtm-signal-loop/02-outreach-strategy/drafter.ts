// Writes one outreach draft. Claude gets the playbook page (as stored in
// Coconut), the account, the verified evidence and the chosen arm, and
// returns structured output: the message plus the exact span it cites.
// The caller then checks the draft against the house rules.

import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { ANGLES, SIGNALS, findAsk, type Angle, type Channel, type OutreachSignal } from "../shared/catalog.js";
import { DRAFT_DEFAULTS, REHEARSAL, claude, claudeFailed } from "../shared/env.js";

export const DraftOut = z.object({
  subject: z.string().nullable().describe("Email subject line, or null for LinkedIn."),
  body: z.string().describe("The message, ready for a human to review. Plain text."),
  cited_span: z.string().describe("The exact words from the evidence that the message refers to, copied verbatim."),
});
export type DraftOut = z.infer<typeof DraftOut>;

export interface DraftBrief {
  accountName: string;
  industry: string;
  segment: string;
  framing: "partner" | "practitioner";
  signal: OutreachSignal;
  evidence: string;
  namedOwner: string | null;
  angle: Angle;
  channel: Channel;
  playbook: string;
  /** Set on a retry: what the previous attempt got wrong. */
  feedback?: string[];
}

export const LIMITS: Record<Channel, number> = { linkedin: 110, email: 160 };

const SYSTEM = `You write first-touch B2B outreach drafts for a human to review and send.
Follow the team's playbook (below the brief) exactly. In particular:
- Lead with the verified evidence. Quote it; never add facts that are not in it.
- Partner voice: peer to peer, about outcomes and senior time. Practitioner voice: concrete, about how the work gets done.
- LinkedIn: this is the first message after a connect. It must contain NO ask: no question mark, no meeting, call, demo or time request.
- Email: at most one soft ask, at the end.
- Short. No flattery, no exclamation marks, no buzzwords.`;

export async function writeDraft(brief: DraftBrief): Promise<DraftOut> {
  return REHEARSAL ? mockDraft(brief) : claudeDraft(brief);
}

async function claudeDraft(brief: DraftBrief): Promise<DraftOut> {
  const content = [
    `Account: ${brief.accountName} (${brief.industry}, ${brief.segment})`,
    `Voice: ${brief.framing}`,
    `Signal: ${SIGNALS[brief.signal].label}`,
    `Verified evidence (quote from this only): "${brief.evidence}"`,
    `Named owner: ${brief.namedOwner ?? "none (the role may be vacant)"}`,
    `Angle: ${brief.angle}: ${ANGLES[brief.angle]}`,
    `Channel: ${brief.channel} (max ${LIMITS[brief.channel]} words)`,
    ...(brief.feedback?.length ? ["", "Your previous draft broke these rules; fix them:", ...brief.feedback.map((f) => `- ${f}`)] : []),
    "",
    "<playbook>",
    brief.playbook,
    "</playbook>",
  ].join("\n");
  const message = await claude()
    .beta.messages.parse({
      ...DRAFT_DEFAULTS,
      max_tokens: 8000,
      output_config: { effort: "medium", format: betaZodOutputFormat(DraftOut) },
      system: SYSTEM,
      messages: [{ role: "user", content }],
    })
    .catch((err: unknown) => {
      throw claudeFailed(err);
    });
  if (!message.parsed_output) throw new Error(`No draft returned (stop reason: ${message.stop_reason}).`);
  return message.parsed_output;
}

/** The rules a draft must pass before a human ever sees it. Empty means clean. */
export function draftFlags(brief: Pick<DraftBrief, "channel" | "evidence">, out: DraftOut): string[] {
  const flags: string[] = [];
  if (!out.cited_span || !brief.evidence.includes(out.cited_span)) flags.push("cited span is not verbatim from the evidence");
  if (brief.channel === "linkedin") {
    const ask = findAsk(out.body);
    if (ask) flags.push(`first message after connect contains an ask ("${ask}")`);
  }
  const words = out.body.split(/\s+/).filter(Boolean).length;
  if (words > LIMITS[brief.channel]) flags.push(`too long: ${words} words, limit ${LIMITS[brief.channel]}`);
  if (/!/.test(out.body)) flags.push("exclamation mark");
  return flags;
}

// --- Offline stand-in ----------------------------------------------------------

const OPENERS: Record<Angle, (q: string) => string> = {
  mandate: (q) => `Saw the news: "${q}" The first stretch in a role like that is usually a hunt for where the firm's knowledge actually lives.`,
  inherit: (q) => `Noticed the opening: "${q}" Whoever takes it inherits every memo, playbook and decision log on day one, in whatever shape they are in.`,
  echo: (q) => `"${q}" That line stayed with me. Most teams say the same thing in quieter words.`,
  "peer-proof": (q) => `Read this: "${q}" A firm about your size started from the same place. What changed it was one shared place for decisions and memos, with an owner on every page.`,
};

const VOICE = {
  partner: "For a partnership, the cost shows up as senior time spent re-finding old work.",
  practitioner: "For whoever owns it, the first win is usually one source the team can search, with clear owners per page.",
} as const;

const SUBJECTS: Record<Angle, string> = {
  mandate: "The first 90 days of a new data lead",
  inherit: "What your next Head of AI inherits",
  echo: "Re-finding the memo",
  "peer-proof": "How a similar firm fixed scattered context",
};

/** Deterministic, rule-abiding, and a little wooden: a rehearsal, not a writer. */
export function mockDraft(brief: DraftBrief): DraftOut {
  const first = brief.namedOwner?.split(/[ ,]/)[0];
  const greeting = first ? `Hi ${first},` : "Hello,";
  const closer =
    brief.channel === "linkedin"
      ? "No pitch here. Thought the pattern might be useful as you plan the year."
      : "If it helps, I can send the one-page version of how others set this up. Worth a reply?";
  const body = [greeting, "", OPENERS[brief.angle](brief.evidence), VOICE[brief.framing], "", closer].join("\n");
  return { subject: brief.channel === "email" ? SUBJECTS[brief.angle] : null, body, cited_span: brief.evidence };
}
