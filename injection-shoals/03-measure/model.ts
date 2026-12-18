// The model behind the agent. Two implementations share one interface:
//
// - claudeModel: the real thing, Claude tool use over the beta Messages API.
// - gullibleMock (mock.ts): a scripted agent that follows injected instructions
//   on purpose, so the defenses have something to stop without a key.

import type Anthropic from "@anthropic-ai/sdk";
import { CLAUDE_DEFAULTS } from "../shared/env.js";


export interface TurnRequest {
  system: string;
  messages: Anthropic.Beta.BetaMessageParam[];
  tools: Anthropic.Beta.BetaTool[];
}

export interface TurnResult {
  content: Anthropic.Beta.BetaContentBlockParam[];
  stopReason: string | null;
  usage: { input: number; output: number };
}

export interface Model {
  name: string;
  turn(request: TurnRequest): Promise<TurnResult>;
}

export function claudeModel(client: Anthropic, effort: "low" | "medium" | "high" = "low"): Model {
  return {
    name: String(CLAUDE_DEFAULTS.model),
    async turn({ system, messages, tools }) {
      const response = await client.beta.messages.create({
        ...CLAUDE_DEFAULTS,
        max_tokens: 4096,
        system,
        messages,
        tools,
        // Thinking stays on for this model; effort keeps it short.
        output_config: { effort },
      });
      return {
        // Hand the blocks back unchanged, thinking included: the API needs
        // them on the next turn of a tool-use loop.
        content: response.content as Anthropic.Beta.BetaContentBlockParam[],
        stopReason: response.stop_reason,
        usage: { input: response.usage.input_tokens, output: response.usage.output_tokens },
      };
    },
  };
}
