// Offline tests for bin/decide.mjs: spec validation, the mock, and the
// provider adapters' request and response shapes. Run: node --test test/
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  claudeAdapter,
  decideItem,
  geminiAdapter,
  makeAnswer,
  mockAnswer,
  novelFacts,
  openaiAdapter,
  scopeFor,
  validateSpec,
} from "../bin/decide.mjs";

const spec = (name) => JSON.parse(readFileSync(fileURLToPath(new URL(`../specs/${name}.json`, import.meta.url)), "utf8"));
const triage = spec("triage");
const sum = (o) => Object.values(o).reduce((a, b) => a + b, 0);

test("the repo specs are valid", () => {
  for (const name of ["triage", "hygiene", "freshness"]) assert.deepEqual(validateSpec(spec(name)), [], name);
});

test("invalid specs are refused", () => {
  assert.ok(validateSpec({ questions: [] }).length > 0);
  assert.ok(validateSpec({ questions: [{ name: "x", type: "choice", prompt: "?", options: [{ value: "a" }] }] }).length > 0);
  assert.ok(validateSpec({ questions: [{ name: "x", type: "vibes", prompt: "?" }] }).length > 0);
});

test("every answer has the one normalized shape", async () => {
  const item = { id: "t-1", input: "The shower is leaking all over the floor right now" };
  const { answers } = await decideItem("mock", triage, item);
  for (const a of answers) {
    assert.deepEqual(Object.keys(a).sort(), ["answer", "confidence", "name", "probabilities", "type"]);
    assert.ok(Math.abs(sum(a.probabilities) - 1) < 0.01, `${a.name} sums to 1`);
    assert.equal(a.confidence, Math.max(...Object.values(a.probabilities)));
  }
  assert.equal(answers[0].answer, "maintenance");
});

test("the mock is deterministic per seed, and the seed matters", () => {
  const item = { id: "t-2", input: "Could we get two extra towels?" };
  const q = triage.questions[0];
  assert.deepEqual(mockAnswer(q, item, "reef"), mockAnswer(q, item, "reef"));
  assert.notDeepEqual(mockAnswer(q, item, "reef"), mockAnswer(q, item, "lagoon"));
});

test("makeAnswer renormalizes and fills missing options", () => {
  const a = makeAnswer(triage.questions[0], { boats: 3, kitchen: 1 });
  assert.equal(a.answer, "boats");
  assert.equal(a.probabilities.boats, 0.75);
  assert.equal(a.probabilities.other, 0);
});

test("requests carry questions, options and descriptions, not rehearsal hints", () => {
  for (const body of [openaiAdapter.request(triage, { input: "x" }), geminiAdapter.request(triage, { input: "x" })]) {
    const text = JSON.stringify(body);
    assert.ok(!text.includes("keywords") && !text.includes("mock") && !text.includes("fallbackBias"));
    assert.ok(text.includes("manual") || text.includes("A person will read it"));
  }
  assert.equal(openaiAdapter.request(triage, { input: "x" }).questions.length, 2);
});

test("OpenAI-style answers: by name or in order, probability or probabilities", () => {
  const answers = openaiAdapter.parse(triage, {
    answers: [
      { name: "route", probabilities: [{ value: "boats", probability: 0.7 }, { value: "other", probability: 0.3 }], confidence: 0.7 },
      { probability: 0.2, confidence: 0.8 },
    ],
  });
  assert.equal(answers[0].answer, "boats");
  assert.equal(answers[1].answer, "no");
  assert.equal(answers[1].probabilities.yes, 0.2);
  assert.equal(answers[1].confidence, 0.8);
});

test("Gemini-style answers", () => {
  const answers = geminiAdapter.parse(triage, {
    answers: [{ id: "urgent", yesProbability: 0.9 }, { id: "route", optionProbabilities: { kitchen: 0.6, other: 0.4 } }],
  });
  assert.equal(answers[0].answer, "kitchen");
  assert.equal(answers[1].answer, "yes");
  assert.equal(answers[1].confidence, 0.9);
});

test("Claude structured output: probabilities, and judge mode", () => {
  const schema = claudeAdapter.schema(triage, false);
  assert.deepEqual(schema.required, ["route", "urgent"]);
  assert.deepEqual(schema.properties.urgent.properties.probabilities.required, ["yes", "no"]);
  const decided = claudeAdapter.parse(triage, { route: { probabilities: { boats: 0.5, other: 0.5 } }, urgent: { probabilities: { yes: 0.1, no: 0.9 } } });
  assert.equal(decided[1].answer, "no");
  const judged = claudeAdapter.parse(triage, { route: { answer: "kitchen", confidence: 90 }, urgent: { answer: "no", confidence: 99 } }, true);
  assert.deepEqual(judged[0].probabilities, { kitchen: 0.9 });
  assert.equal(judged[1].confidence, 0.99);
});

test("novel facts: times, prices and identifiers the page does not have", () => {
  const input = "=== PAGE ===\nLast ferry 17:30, massage €80\n=== NEWER EVIDENCE ===\nLast ferry 16:30, massage €80, network CoveGuest-North";
  assert.equal(novelFacts(input), 2);
});

test("scopeFor picks one decision's section", () => {
  const log = "# Log\n### [a] A\nalpha\n### [b] B\nbeta\n";
  assert.equal(scopeFor(log, "b"), "### [b] B\nbeta\n");
  assert.equal(scopeFor(log, undefined), log);
});
