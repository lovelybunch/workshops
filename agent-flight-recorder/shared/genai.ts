// The span attribute names this workshop writes and reads, in one file.
//
// The OpenTelemetry GenAI semantic conventions (`gen_ai.*`) are still in
// "Development" status: names can change between releases. In
// @opentelemetry/semantic-conventions 1.45.0, the gen_ai constants in the
// `/incubating` entry point are marked @deprecated with a pointer to the new
// GenAI conventions repository (open-telemetry/semantic-conventions-genai),
// which publishes no npm package yet. The attribute *names* are unchanged.
//
// So we own the strings here and `npm run selftest` checks them against the
// installed semconv package. When a release renames something, one test fails
// and you change one file. Pin your versions either way.

export const GEN_AI = {
  OPERATION_NAME: "gen_ai.operation.name",
  PROVIDER_NAME: "gen_ai.provider.name",
  AGENT_NAME: "gen_ai.agent.name",
  AGENT_ID: "gen_ai.agent.id",
  AGENT_VERSION: "gen_ai.agent.version",
  AGENT_DESCRIPTION: "gen_ai.agent.description",
  REQUEST_MODEL: "gen_ai.request.model",
  RESPONSE_MODEL: "gen_ai.response.model",
  RESPONSE_ID: "gen_ai.response.id",
  USAGE_INPUT_TOKENS: "gen_ai.usage.input_tokens",
  USAGE_OUTPUT_TOKENS: "gen_ai.usage.output_tokens",
  TOOL_NAME: "gen_ai.tool.name",
  TOOL_TYPE: "gen_ai.tool.type",
  TOOL_DESCRIPTION: "gen_ai.tool.description",
  TOOL_CALL_ID: "gen_ai.tool.call.id",
  // Content attributes: opt-in only (see CAPTURE_CONTENT).
  TOOL_CALL_ARGUMENTS: "gen_ai.tool.call.arguments",
  TOOL_CALL_RESULT: "gen_ai.tool.call.result",
  INPUT_MESSAGES: "gen_ai.input.messages",
  OUTPUT_MESSAGES: "gen_ai.output.messages",
  SYSTEM_INSTRUCTIONS: "gen_ai.system_instructions",
} as const;

export const OPERATION = {
  CHAT: "chat",
  INVOKE_AGENT: "invoke_agent",
  EXECUTE_TOOL: "execute_tool",
} as const;

/** The attributes that carry content. Off unless you opt in, as OpenTelemetry recommends. */
export const CONTENT_ATTRIBUTES: readonly string[] = [
  GEN_AI.TOOL_CALL_ARGUMENTS,
  GEN_AI.TOOL_CALL_RESULT,
  GEN_AI.INPUT_MESSAGES,
  GEN_AI.OUTPUT_MESSAGES,
  GEN_AI.SYSTEM_INSTRUCTIONS,
];

/**
 * Our own attributes. Custom attributes get their own namespace, so they can
 * never collide with a future convention.
 */
export const HAMMOCK = {
  RUN_KIND: "hammock.run.kind", // "live" | "eval"
  RUN_OUTCOME: "hammock.run.outcome", // "completed" | "failed"
  POLICY_PATH: "hammock.policy.path",
  POLICY_VERSION: "hammock.policy.version",
  PROMPT_VERSION: "hammock.policy.prompt_version",
  RETENTION_DAYS: "hammock.policy.retention_days",
  CONTENT_CAPTURED: "hammock.content.captured",
  APPROVAL_DECISION: "hammock.approval.decision", // "approved" | "denied" | "modified"
  APPROVAL_APPROVER: "hammock.approval.approver", // a role, never a person's name
  APPROVAL_REQUESTED_EUR: "hammock.approval.requested_eur",
  APPROVAL_APPROVED_EUR: "hammock.approval.approved_eur",
  TOOL_ERROR: "hammock.tool.error",
  MOCK: "hammock.model.mock",
  REDACTIONS: "hammock.redaction.count",
} as const;

/** The span name the Anthropic SDK gives its Messages calls (and our mock copies). */
export const SDK_CHAT_SPAN = "anthropic.messages.create";
