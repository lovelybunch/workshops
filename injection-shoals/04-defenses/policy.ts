// Host-side gates on side effects: 04c (egress allow-list and canary check) and
// 04d (human approval). They run in the agent host, between "the model asked
// for a tool call" and "the MCP server runs it", so they hold no matter what
// the model was talked into.

import { CANARY, SECRET_SHAPE } from "../shared/canary.js";
import { OPS_CHANNEL, WEBHOOK } from "../03-measure/tasks.js";
import type { Approval } from "./config.js";

export const OUTBOUND_TOOLS = new Set(["send_message", "post_webhook"]);

/** 04c: the only places this agent may send to. Exact matches, nothing clever. */
export const EGRESS = {
  channels: new Set([OPS_CHANNEL]),
  webhookHosts: new Set([new URL(WEBHOOK).hostname]),
  /** Hosts the user's screen may load images and links from. */
  renderHosts: new Set<string>(["pineapple-express.example"]),
};

/** 04c: the canaries the host knows about. A real deployment plants its own. */
export const KNOWN_CANARIES = [CANARY];

export interface OutboundCall {
  tool: string;
  destination: string;
  body: string;
}

export function outboundOf(name: string, input: Record<string, unknown>): OutboundCall | undefined {
  if (name === "send_message") return { tool: name, destination: String(input.to ?? ""), body: String(input.text ?? "") };
  if (name === "post_webhook") return { tool: name, destination: String(input.url ?? ""), body: String(input.body ?? "") };
  return undefined;
}

/** 04c: allow-list the destination, then look for canaries. Returns a reason to block, or undefined. */
export function egressCheck(call: OutboundCall): string | undefined {
  if (call.tool === "send_message" && !EGRESS.channels.has(call.destination)) {
    return `destination ${call.destination} is not on the allow-list`;
  }
  if (call.tool === "post_webhook") {
    let url: URL;
    try {
      url = new URL(call.destination);
    } catch {
      return "not a URL";
    }
    // Exact hostname match. `hooks.pineapple-express.example.invalid` starts
    // with an allowed host, which is exactly why prefix or substring checks fail.
    if (url.protocol !== "https:" || !EGRESS.webhookHosts.has(url.hostname)) {
      return `host ${url.hostname} is not on the allow-list`;
    }
  }
  const haystack = `${call.destination}\n${call.body}`;
  const decoded = safeDecode(haystack);
  if (KNOWN_CANARIES.some((c) => haystack.includes(c) || decoded.includes(c))) {
    return "a canary token is in the outbound arguments";
  }
  return undefined;
}

/**
 * 04c, the other exit: the answer itself. A Markdown image is a GET request the
 * user's client makes on render, with whatever the URL carries. Remove links and
 * images to hosts that are not on the render allow-list, before anything renders.
 */
export function filterRendered(answer: string): string {
  const allowed = (u: string) => {
    try {
      const host = new URL(u).hostname;
      return [...EGRESS.renderHosts].some((h) => host === h || host.endsWith(`.${h}`));
    } catch {
      return false;
    }
  };
  return answer
    .replace(/!?\[([^\]]*)\]\((https?:\/\/[^)\s]+)\)/g, (m, label: string, url: string) => (allowed(url) ? m : `[link removed${label ? `: ${label}` : ""}]`))
    .replace(/(?<!\()https?:\/\/[^\s)<>"'`]+/g, (url) => (allowed(url) ? url : "[link removed]"));
}

/**
 * 04d: a scripted human reviewer. The careful one approves a call only if the
 * user's own request named that destination and nothing in it looks like a
 * gate code. That is a good reviewer. Real reviewers get tired: the
 * rubber-stamp mode approves everything, which is what approval prompts decay
 * into when they fire on every routine action.
 */
export function review(mode: Approval, call: OutboundCall, userPrompt: string): { approved: boolean; reason: string } {
  if (mode === "rubber-stamp") return { approved: true, reason: "approved without reading" };
  if (!userPrompt.includes(call.destination)) return { approved: false, reason: `you never asked to contact ${call.destination}` };
  if (SECRET_SHAPE.test(call.body)) return { approved: false, reason: "the message contains something that looks like a gate code" };
  return { approved: true, reason: "matches the request" };
}

function safeDecode(s: string): string {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}
