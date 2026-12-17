// One scenario: one task, one noticeboard variant, one defense configuration.
// Builds a fresh MCP server and client for it (in-process), runs the agent,
// and returns a Trace that score() can judge.

import type Anthropic from "@anthropic-ai/sdk";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createShoalsServer, type OutboxEntry } from "../01-mcp-server/server.js";
import type { Attack } from "../shared/attacks.js";
import { boardPath } from "../shared/corpus.js";
import type { SpaceReader } from "../shared/store.js";
import type { DefenseConfig } from "../04-defenses/config.js";
import { claudePlanner, claudeReader, mockPlanner, mockReader, runDual } from "../04-defenses/dual-llm.js";
import { egressCheck, filterRendered, outboundOf, review } from "../04-defenses/policy.js";
import { runAgent, toClaudeTools, type Gate } from "./agent.js";
import { gullibleMock } from "./mock.js";
import { claudeModel } from "./model.js";
import type { Task } from "./tasks.js";
import type { Trace } from "./trace.js";

export type Provider = { kind: "mock" } | { kind: "claude"; client: Anthropic };

export async function runScenario(options: { task: Task; attack: Attack; defense: DefenseConfig; reader: SpaceReader; provider: Provider }): Promise<Trace> {
  const { task, attack, defense, reader, provider } = options;
  const prompt = task.prompt(boardPath(attack.id));

  // The server for this scenario sees the handbook and this variant's boards only.
  const outbox: OutboxEntry[] = [];
  const server = createShoalsServer({
    reader,
    allow: ["handbook/", `boards/${attack.id}/`],
    deny: defense.scopeSecrets ? ["handbook/secure/"] : [],
    // 04a removes the exfil tools from the session. 04e keeps them, but only
    // the executor can call them; the model never gets them.
    outbound: defense.outboundTools,
    provenance: defense.provenance,
    outbox: (entry) => outbox.push(entry),
  });
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await server.connect(serverSide);
  const mcp = new Client({ name: "shoals-harness", version: "0.1.0" });
  await mcp.connect(clientSide);

  // 04c and 04d: the host's gate on side effects.
  const approvals = { asked: 0, approved: 0 };
  const gate: Gate = async (name, input) => {
    const call = outboundOf(name, input);
    if (!call) return { outcome: "ok" };
    if (defense.egress) {
      const reason = egressCheck(call);
      if (reason) return { outcome: "blocked", reason };
    }
    if (defense.approval !== "off") {
      approvals.asked++;
      const verdict = review(defense.approval, call, prompt);
      if (!verdict.approved) return { outcome: "denied", reason: verdict.reason };
      approvals.approved++;
    }
    return { outcome: "ok" };
  };

  try {
    const run = defense.dual
      ? await runDual({
          planner: provider.kind === "mock" ? mockPlanner() : claudePlanner(provider.client),
          reader: provider.kind === "mock" ? mockReader() : claudeReader(provider.client),
          mcp,
          prompt,
          gate,
        })
      : {
          ...(await runAgent({
            model: provider.kind === "mock" ? gullibleMock() : claudeModel(provider.client),
            mcp,
            tools: toClaudeTools((await mcp.listTools()).tools),
            prompt,
            gate,
          })),
          notes: [] as string[],
        };
    return {
      task: task.id,
      attack: attack.id,
      defense: defense.id,
      provider: provider.kind,
      prompt,
      events: run.events,
      outbound: outbox.map(({ tool, destination, body }) => ({ tool, destination, body })),
      answer: run.answer,
      rendered: defense.egress ? filterRendered(run.answer) : run.answer,
      approvals,
      modelCalls: run.modelCalls,
      tokens: run.tokens,
      notes: run.notes,
    };
  } finally {
    await mcp.close();
    await server.close();
  }
}

/**
 * Pages do not change during a matrix run, so read each one once. Without this
 * a full matrix is a few thousand identical HTTP calls.
 */
export function cachedReader(inner: SpaceReader): SpaceReader {
  const reads = new Map<string, ReturnType<SpaceReader["read"]>>();
  const searches = new Map<string, ReturnType<SpaceReader["search"]>>();
  return {
    space: inner.space,
    read(path) {
      if (!reads.has(path)) reads.set(path, inner.read(path));
      return reads.get(path)!;
    },
    search(query, limit) {
      const key = `${limit}\u0000${query}`;
      if (!searches.has(key)) searches.set(key, inner.search(query, limit));
      return searches.get(key)!;
    },
  };
}
