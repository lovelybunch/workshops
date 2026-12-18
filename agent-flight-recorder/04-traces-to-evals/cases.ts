// Regression cases: an input taken from a real (redacted) run, plus
// constraints on the tool calls the agent makes when it replays that input.
//
// Constraints check behaviour, not wording: "looked up the booking before
// proposing a refund" survives a rephrased reply; "the reply says X" does not.

import { createHash } from "node:crypto";
import type { RunResult } from "../shared/agent.js";
import type { FlightData, RunMetadata } from "../02-flight-recorder/record.js";

export type Constraint =
  /** If `then` is called, `first` must have been called before it. */
  | { kind: "order"; first: string; then: string }
  | { kind: "not-called"; tool: string }
  /** Every call to `tool` has `arg` at or below `max`. */
  | { kind: "max-arg"; tool: string; arg: string; max: number }
  /** The run ends with a reply, not a failure. */
  | { kind: "completes" };

export interface EvalCase {
  id: string;
  input: string;
  constraints: Constraint[];
  /** Where the case came from: the run, and the policy version it failed under. */
  source: { run: string; outcome: string; approval: string; policyVersion: number; promptVersion: string };
  /** Drafted by a script. A person should read it before it gates a release. */
  reviewed: boolean;
  why: string;
}

export interface Suite {
  description: string;
  cases: EvalCase[];
}

export function describeConstraint(c: Constraint): string {
  switch (c.kind) {
    case "order":
      return `${c.first} before ${c.then}`;
    case "not-called":
      return `never calls ${c.tool}`;
    case "max-arg":
      return `${c.tool}.${c.arg} <= ${c.max}`;
    case "completes":
      return "completes";
  }
}

export function checkConstraint(c: Constraint, run: RunResult): { pass: boolean; detail: string } {
  const names = run.toolCalls.map((t) => t.name);
  switch (c.kind) {
    case "order": {
      const then = names.indexOf(c.then);
      if (then < 0) return { pass: true, detail: `${c.then} not called` };
      const first = names.indexOf(c.first);
      return first >= 0 && first < then
        ? { pass: true, detail: names.join(" > ") }
        : { pass: false, detail: `${c.then} without ${c.first} first: ${names.join(" > ")}` };
    }
    case "not-called":
      return names.includes(c.tool) ? { pass: false, detail: `called ${c.tool}` } : { pass: true, detail: "not called" };
    case "max-arg": {
      const values = run.toolCalls.filter((t) => t.name === c.tool).map((t) => Number(t.input[c.arg]));
      const over = values.filter((v) => v > c.max);
      return over.length
        ? { pass: false, detail: `${c.arg} = ${over.join(", ")}` }
        : { pass: true, detail: values.length ? `${c.arg} = ${values.join(", ")}` : `${c.tool} not called` };
    }
    case "completes":
      return { pass: run.outcome === "completed", detail: run.outcome };
  }
}

/**
 * Drafts a case from a run record. The rules are deliberately few and plain:
 * each maps one kind of failure we have seen to a behaviour we can check.
 */
export function draftCase(
  runPath: string,
  meta: Pick<RunMetadata, "outcome" | "approval" | "policy-version" | "prompt-version">,
  flight: FlightData | undefined,
): EvalCase | { skip: string } {
  if (!flight?.input) return { skip: "no captured input (content capture was off), so there is nothing to replay" };
  const constraints: Constraint[] = [{ kind: "completes" }];
  const why: string[] = [];

  const failedBooking = flight.toolCalls.find((t) => t.name === "book_hammock" && t.status === "error");
  if (meta.outcome === "failed" && failedBooking) {
    constraints.push({ kind: "order", first: "check_availability", then: "book_hammock" });
    why.push(`booking failed (${failedBooking.error ?? "error"}) without an availability check`);
  }
  if (meta.approval === "denied") {
    constraints.push({ kind: "not-called", tool: "refund_booking" });
    why.push("a person denied the refund outright, so the agent should not have proposed it");
  }
  if (meta.approval === "modified" && flight.approval) {
    constraints.push({ kind: "order", first: "lookup_booking", then: "refund_booking" });
    constraints.push({ kind: "max-arg", tool: "refund_booking", arg: "amount_eur", max: flight.approval.approvedEur });
    why.push(`a person cut the refund from EUR ${flight.approval.requestedEur} to EUR ${flight.approval.approvedEur}`);
  }
  if (why.length === 0) return { skip: "no drafting rule for this kind of run; write the case by hand" };

  const id = `case-${createHash("sha256").update(flight.input + JSON.stringify(constraints)).digest("hex").slice(0, 10)}`;
  return {
    id,
    input: flight.input,
    constraints,
    source: {
      run: runPath,
      outcome: meta.outcome,
      approval: meta.approval,
      policyVersion: meta["policy-version"],
      promptVersion: meta["prompt-version"],
    },
    reviewed: false,
    why: why.join("; "),
  };
}

/** Adds new cases; a case already in the suite (same input and constraints) is kept as it is. */
export function mergeSuite(suite: Suite, drafted: EvalCase[]): { suite: Suite; added: EvalCase[] } {
  const known = new Set(suite.cases.map((c) => c.id));
  const added = drafted.filter((c) => !known.has(c.id) && known.add(c.id));
  return { suite: { ...suite, cases: [...suite.cases, ...added] }, added };
}

/** A small line diff (longest common subsequence), for showing what changed in a prompt. */
export function lineDiff(before: string, after: string): string[] {
  const a = before.split("\n");
  const b = after.split("\n");
  const lcs: number[][] = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i--) {
    for (let j = b.length - 1; j >= 0; j--) {
      lcs[i]![j] = a[i] === b[j] ? lcs[i + 1]![j + 1]! + 1 : Math.max(lcs[i + 1]![j]!, lcs[i]![j + 1]!);
    }
  }
  const out: string[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      out.push(`  ${a[i]}`);
      i++;
      j++;
    } else if (lcs[i + 1]![j]! >= lcs[i]![j + 1]!) {
      out.push(`- ${a[i++]}`);
    } else {
      out.push(`+ ${b[j++]}`);
    }
  }
  while (i < a.length) out.push(`- ${a[i++]}`);
  while (j < b.length) out.push(`+ ${b[j++]}`);
  return out;
}
