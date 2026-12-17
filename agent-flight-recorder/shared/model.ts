// The concierge's model, behind one small interface with two implementations:
//
// - `anthropicModel`: Claude through @anthropic-ai/sdk. The SDK emits its own
//   OpenTelemetry span per call (`anthropic.messages.create`, gen_ai.* attributes,
//   token usage) under whatever span is active, so we add nothing here.
// - `mockModel` (shared/mock-model.ts): a deterministic stand-in for rehearsals.
//   It emits a span with the same name and attributes, so everything downstream
//   (span tree, flight recorder, reports) is exercised exactly as with Claude.

import Anthropic from "@anthropic-ai/sdk";
import { claude, CLAUDE_DEFAULTS } from "./env.js";

export interface ModelRequest {
  system: string;
  messages: Anthropic.Beta.Messages.BetaMessageParam[];
  tools: Anthropic.Beta.Messages.BetaTool[];
}

export interface ToolUse {
  id: string;
  name: string;
  input: Record<string, unknown>;
}

export interface ModelTurn {
  /** The assistant turn to append to the conversation, unchanged (thinking blocks included). */
  assistant: Anthropic.Beta.Messages.BetaMessageParam;
  toolUses: ToolUse[];
  text: string;
  stopReason: string | null;
  usage: { inputTokens: number; outputTokens: number };
}

export interface ModelClient {
  readonly label: string;
  create(request: ModelRequest): Promise<ModelTurn>;
}

export function anthropicModel(captureContent: boolean): ModelClient {
  const client = claude(captureContent);
  return {
    label: `${CLAUDE_DEFAULTS.model} (Claude API)`,
    async create({ system, messages, tools }) {
      const response = await client.beta.messages.create({
        ...CLAUDE_DEFAULTS,
        max_tokens: 16000,
        // Thinking is always on for this model; effort is the dial. A concierge needs little.
        output_config: { effort: "low" },
        system,
        tools,
        messages,
      });
      if (response.stop_reason === "refusal") {
        throw new Error(`Claude declined (${response.stop_details?.category ?? "no category"}).`);
      }
      const toolUses: ToolUse[] = [];
      let text = "";
      for (const block of response.content) {
        if (block.type === "tool_use") {
          toolUses.push({ id: block.id, name: block.name, input: block.input as Record<string, unknown> });
        } else if (block.type === "text") {
          text += block.text;
        }
      }
      return {
        assistant: { role: "assistant", content: response.content },
        toolUses,
        text,
        stopReason: response.stop_reason,
        usage: {
          // Cache reads and writes are input too; the SDK's span counts them the same way.
          inputTokens:
            response.usage.input_tokens +
            (response.usage.cache_read_input_tokens ?? 0) +
            (response.usage.cache_creation_input_tokens ?? 0),
          outputTokens: response.usage.output_tokens,
        },
      };
    },
  };
}
