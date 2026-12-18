// From a finished trace to an `agent-run` record: metadata you can query, and a
// short page a person can read. Pure functions, so `npm run selftest` can check
// them without Coconut.

import { SpanStatusCode } from "@opentelemetry/api";
import { hrTimeToMilliseconds } from "@opentelemetry/core";
import type { ReadableSpan } from "@opentelemetry/sdk-trace";
import { GEN_AI, HAMMOCK, OPERATION } from "../shared/genai.js";
import { renderTree } from "../shared/tree.js";

/** The record type: a Coconut template whose metadata schema every run record follows. */
export const AGENT_RUN_TEMPLATE = {
  name: "agent-run",
  path: "templates/agent-run",
  title: "Agent run",
  frontmatter: {
    description: "One agent run, landed by the flight recorder from an OpenTelemetry trace. Redacted.",
    defaultPathPrefix: "runs",
    metadataSchema: {
      fields: [
        { key: "agent", type: "string", required: true },
        { key: "agent-version", type: "string" },
        { key: "model", type: "string" },
        { key: "provider", type: "string" },
        { key: "prompt-version", type: "string" },
        { key: "policy-path", type: "string" },
        { key: "policy-version", type: "number" },
        { key: "tokens-in", type: "number" },
        { key: "tokens-out", type: "number" },
        { key: "tool-calls", type: "number" },
        { key: "tools", type: "list" },
        { key: "outcome", type: "select", options: ["completed", "failed"], required: true },
        { key: "approval", type: "select", options: ["none", "approved", "denied", "modified"], default: "none" },
        { key: "human-override", type: "boolean", default: false },
        { key: "started", type: "datetime", required: true },
        { key: "duration-ms", type: "number" },
        { key: "retention-until", type: "date", required: true },
        { key: "trace-id", type: "string", required: true },
        { key: "content-captured", type: "boolean", default: false },
        { key: "redactions", type: "number" },
      ],
    },
  },
  content: "# {Run}\n\n## Span tree\n\n## Flight data\n",
};

export interface FlightData {
  input?: string;
  reply?: string;
  toolCalls: Array<{ name: string; status: "ok" | "error"; error?: string; args?: unknown }>;
  approval?: { decision: string; approver: string; requestedEur: number; approvedEur: number };
}

export interface RunMetadata {
  agent: string;
  "agent-version": string;
  model: string;
  provider: string;
  "prompt-version": string;
  "policy-path": string;
  "policy-version": number;
  "tokens-in": number;
  "tokens-out": number;
  "tool-calls": number;
  tools: string[];
  outcome: "completed" | "failed";
  approval: "none" | "approved" | "denied" | "modified";
  "human-override": boolean;
  started: string;
  "duration-ms": number;
  "retention-until": string;
  "trace-id": string;
  "content-captured": boolean;
  redactions: number;
}

export interface RunRecord {
  /** Space-relative page path. */
  path: string;
  title: string;
  metadata: RunMetadata;
  flight: FlightData;
  tree: string;
}

const str = (v: unknown, fallback = "") => (typeof v === "string" ? v : fallback);
const num = (v: unknown) => (typeof v === "number" ? v : 0);

/** The text of the first part of a gen_ai.input/output.messages attribute, if captured. */
export function firstText(attribute: unknown): string | undefined {
  if (typeof attribute !== "string") return undefined;
  try {
    const messages = JSON.parse(attribute) as Array<{ parts?: Array<{ content?: string }> }>;
    return messages[0]?.parts?.[0]?.content;
  } catch {
    return undefined;
  }
}

export function addDays(isoDate: string, days: number): string {
  return new Date(new Date(isoDate).getTime() + days * 86_400_000).toISOString().slice(0, 10);
}

/** Builds the record for one trace, or undefined when the trace is not a live agent run. */
export function buildRunRecord(spans: ReadableSpan[]): RunRecord | undefined {
  const root = spans.find((s) => s.attributes[GEN_AI.OPERATION_NAME] === OPERATION.INVOKE_AGENT);
  if (!root || root.attributes[HAMMOCK.RUN_KIND] === "eval") return undefined;
  const a = root.attributes;
  const chats = spans.filter((s) => s.attributes[GEN_AI.OPERATION_NAME] === OPERATION.CHAT);
  const tools = spans
    .filter((s) => s.attributes[GEN_AI.OPERATION_NAME] === OPERATION.EXECUTE_TOOL)
    .sort((x, y) => hrTimeToMilliseconds(x.startTime) - hrTimeToMilliseconds(y.startTime));
  const approvalSpan = spans.find((s) => s.attributes[HAMMOCK.APPROVAL_DECISION] !== undefined);

  const traceId = root.spanContext().traceId;
  const started = new Date(hrTimeToMilliseconds(root.startTime)).toISOString().replace(/\.\d{3}Z$/, "Z");
  const approval = (str(approvalSpan?.attributes[HAMMOCK.APPROVAL_DECISION], "none") as RunMetadata["approval"]);
  const lastChat = chats[chats.length - 1];
  const contentCaptured = a[HAMMOCK.CONTENT_CAPTURED] === true;

  const flight: FlightData = {
    toolCalls: tools.map((t) => {
      const args = t.attributes[GEN_AI.TOOL_CALL_ARGUMENTS];
      return {
        name: str(t.attributes[GEN_AI.TOOL_NAME]),
        status: t.status.code === SpanStatusCode.ERROR ? ("error" as const) : ("ok" as const),
        ...(t.attributes["error.type"] ? { error: str(t.attributes["error.type"]) } : {}),
        ...(typeof args === "string" ? { args: JSON.parse(args) as unknown } : {}),
      };
    }),
  };
  const input = firstText(a[GEN_AI.INPUT_MESSAGES]);
  const reply = firstText(a[GEN_AI.OUTPUT_MESSAGES]);
  if (input !== undefined) flight.input = input;
  if (reply !== undefined) flight.reply = reply;
  if (approvalSpan) {
    const x = approvalSpan.attributes;
    flight.approval = {
      decision: approval,
      approver: str(x[HAMMOCK.APPROVAL_APPROVER]),
      requestedEur: num(x[HAMMOCK.APPROVAL_REQUESTED_EUR]),
      approvedEur: num(x[HAMMOCK.APPROVAL_APPROVED_EUR]),
    };
  }

  const metadata: RunMetadata = {
    agent: str(a[GEN_AI.AGENT_NAME], "unknown"),
    "agent-version": str(a[GEN_AI.AGENT_VERSION]),
    model: str(lastChat?.attributes[GEN_AI.RESPONSE_MODEL] ?? lastChat?.attributes[GEN_AI.REQUEST_MODEL], "unknown"),
    provider: str(a[GEN_AI.PROVIDER_NAME]),
    "prompt-version": str(a[HAMMOCK.PROMPT_VERSION]),
    "policy-path": str(a[HAMMOCK.POLICY_PATH]),
    "policy-version": num(a[HAMMOCK.POLICY_VERSION]),
    // Summed from the model-call spans, so it is the same whoever made them (SDK or mock).
    "tokens-in": chats.reduce((sum, s) => sum + num(s.attributes[GEN_AI.USAGE_INPUT_TOKENS]), 0),
    "tokens-out": chats.reduce((sum, s) => sum + num(s.attributes[GEN_AI.USAGE_OUTPUT_TOKENS]), 0),
    "tool-calls": tools.length,
    tools: [...new Set(flight.toolCalls.map((t) => t.name))],
    outcome: a[HAMMOCK.RUN_OUTCOME] === "completed" ? "completed" : "failed",
    approval,
    "human-override": approval === "denied" || approval === "modified",
    started,
    "duration-ms": Math.round(hrTimeToMilliseconds(root.duration)),
    "retention-until": addDays(started, num(a[HAMMOCK.RETENTION_DAYS]) || 183),
    "trace-id": traceId,
    "content-captured": contentCaptured,
    redactions: num(a[HAMMOCK.REDACTIONS]),
  };

  const title = [`Run ${traceId.slice(0, 8)}`, metadata.outcome, approval !== "none" ? `refund ${approval}` : ""]
    .filter(Boolean)
    .join(" · ");
  return { path: `runs/${started.slice(0, 10)}/${traceId}`, title, metadata, flight, tree: renderTree(spans) };
}

/** The page body. Links are page-relative, so they resolve in whatever space you use. */
export function renderRunPage(record: RunRecord): string {
  const m = record.metadata;
  const depth = record.path.split("/").length - 1;
  const up = "../".repeat(depth);
  const policy =
    m["policy-path"] && m["policy-path"] !== "local"
      ? `[${m["policy-path"]}](${up}${m["policy-path"]}) at version ${m["policy-version"]} (prompt ${m["prompt-version"]})`
      : `built-in copy (prompt ${m["prompt-version"]})`;
  const a = record.flight.approval;
  const oversight = a
    ? `refund ${a.decision} by ${a.approver}: EUR ${a.requestedEur} proposed, EUR ${a.approvedEur} approved`
    : "no approval gate on this run";
  const lines = [
    `# ${record.title}`,
    "",
    "| | |",
    "| --- | --- |",
    `| Agent | ${m.agent} ${m["agent-version"]} |`,
    `| Started | ${m.started.replace("T", " ").replace("Z", " UTC")} (${m["duration-ms"]} ms) |`,
    `| Outcome | ${m.outcome} |`,
    `| Model | ${m.model} |`,
    `| Tokens | ${m["tokens-in"]} in, ${m["tokens-out"]} out |`,
    `| Tools | ${m["tool-calls"]} ${m["tool-calls"] === 1 ? "call" : "calls"}: ${m.tools.join(", ") || "none"} |`,
    `| Policy | ${policy} |`,
    `| Human oversight | ${oversight} |`,
    `| Kept until | ${m["retention-until"]} |`,
    `| Trace | \`${m["trace-id"]}\` |`,
    "",
    "## Span tree",
    "",
    "```text",
    record.tree,
    "```",
    "",
    "## Flight data",
    "",
    m["content-captured"]
      ? `Redacted before landing (${m.redactions} replacements). Exercise 04 builds regression cases from this block.`
      : "Content capture was off for this run: no prompts, replies or tool arguments were recorded.",
    "",
    "```json",
    JSON.stringify(record.flight, null, 2),
    "```",
    "",
  ];
  return lines.join("\n");
}

/** Reads the flight data block back out of a run page. */
export function parseFlightData(content: string): FlightData | undefined {
  const match = content.match(/## Flight data[\s\S]*?```json\n([\s\S]*?)\n```/);
  if (!match?.[1]) return undefined;
  return JSON.parse(match[1]) as FlightData;
}
