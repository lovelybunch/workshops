// The judgment step of verification: "does this text really show the
// signal?" Deterministic checks (link, date, window, phrases) run first and
// are cheap. They cannot tell a job ad FOR a Head of AI from a job ad that
// mentions one in a "nice to have" bullet. A model can, if you make it quote
// the exact span, and then check the quote yourself.

import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";
import { SIGNALS, type SignalKindId } from "../shared/catalog.js";
import { JUDGE_DEFAULTS, REHEARSAL, claude, claudeFailed } from "../shared/env.js";

export const Verdict = z.object({
  is_signal: z.boolean().describe("True only if the text itself shows the signal as defined."),
  quote: z
    .string()
    .describe("The shortest verbatim span from the text that shows the signal, copied exactly. Empty string if none."),
  named_person: z
    .string()
    .nullable()
    .describe("The person who owns the problem, exactly as written in the text or author line. Null if nobody is named."),
  reason: z.string().describe("One sentence: why this is or is not the signal."),
});
export type Verdict = z.infer<typeof Verdict>;

export interface JudgeInput {
  kind: SignalKindId;
  text: string;
  author: string;
  /** Rehearsal only: what a careful reader would extract as the person. */
  mockPerson?: string;
}

const SYSTEM = `You verify sales signals for a B2B outbound team. You are given one piece of
source text (a job post, a social post or a news item) and one signal definition.

Decide whether the text itself shows the signal. Be strict:
- The signal must be the subject of the text, not a passing mention. A "nice to have"
  bullet or a reporting line in some other job ad is not the signal.
- Do not infer facts the text does not state. Never invent a person, a date or a link.
- quote must be copied character for character from the text. If there is no such span,
  set is_signal to false and quote to "".`;

export async function judge(input: JudgeInput): Promise<Verdict> {
  return REHEARSAL ? mockJudge(input) : claudeJudge(input);
}

async function claudeJudge(input: JudgeInput): Promise<Verdict> {
  const signal = SIGNALS[input.kind];
  const message = await claude()
    .beta.messages.parse({
      ...JUDGE_DEFAULTS,
      max_tokens: 4000,
      output_config: { effort: "low", format: betaZodOutputFormat(Verdict) },
      system: SYSTEM,
      messages: [
        {
          role: "user",
          content: `Signal: ${signal.label}\nDefinition: ${signal.definition}\n\nAuthor: ${input.author}\nText:\n"""\n${input.text}\n"""`,
        },
      ],
    })
    .catch((err: unknown) => {
      throw claudeFailed(err);
    });
  if (message.stop_reason === "refusal" || !message.parsed_output) {
    return { is_signal: false, quote: "", named_person: null, reason: `Judge gave no verdict (stop reason: ${message.stop_reason}).` };
  }
  return message.parsed_output;
}

/**
 * Offline stand-in. It does what the prompt asks, crudely: find the sentence
 * that carries the signal's core phrase, reject it if it is a nice-to-have
 * or someone else's reporting line, and quote it verbatim.
 */
export function mockJudge(input: JudgeInput): Verdict {
  const core = SIGNALS[input.kind].requires[0]!;
  const sentences = input.text.split(/(?<=[.!?])\s+|\n+/).map((s) => s.trim()).filter(Boolean);
  const hit = sentences.find((s) => core.test(s));
  if (!hit) return { is_signal: false, quote: "", named_person: null, reason: "No sentence carries the signal." };
  const disqualifier = hit.match(/nice[- ]to[- ]have|bonus|a plus|preferred|partnering with|report(s|ing)? to (our|the|a) head/i);
  if (disqualifier) {
    return {
      is_signal: false,
      quote: hit,
      named_person: null,
      reason: `The phrase appears as "${disqualifier[0]}", a side mention, not the role or event itself.`,
    };
  }
  return {
    is_signal: true,
    quote: hit,
    named_person: SIGNALS[input.kind].impliesOwner ? (input.mockPerson ?? null) : null,
    reason: `The text states it directly: ${SIGNALS[input.kind].label.toLowerCase()}.`,
  };
}
