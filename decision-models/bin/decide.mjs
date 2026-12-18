#!/usr/bin/env node
// decide: send shared evidence plus a batch of typed, bounded questions to a
// decision model, and print one normalized answer per question.
//
//   node bin/decide.mjs --spec specs/triage.json < evidence.txt
//   node bin/decide.mjs --spec specs/triage.json --jsonl < items.jsonl > answers.jsonl
//   node bin/decide.mjs --spec specs/triage.json --jsonl --judge < items.jsonl
//
// Input with --jsonl: one {"id": "...", "input": "..."} per line.
// Output: one JSON object per item, in input order:
//
//   { id, provider, model, spec, mode, answers: [{ name, type, answer,
//     probabilities: { option: p }, confidence }], usage, latencyMs }
//
// Providers (DECIDE_PROVIDER or --provider): mock (default, offline),
// openai, gemini, claude. Everything provider-specific lives in one adapter
// per provider; the rest of the workshop only ever sees the normalized shape.
// Thresholds are NOT applied here. Bands and actions are policy, and policy
// lives in the shell scripts and policy/thresholds.json.

import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

// ---------------------------------------------------------------- spec

const TYPES = new Set(["predicate", "choice", "score"]);

/** The answer space of a question: option values in order. */
export function optionValues(q) {
  if (q.type === "predicate") return ["yes", "no"];
  return (q.type === "choice" ? q.options : q.levels).map((o) => o.value);
}

export function validateSpec(spec) {
  const problems = [];
  if (!spec || !Array.isArray(spec.questions) || spec.questions.length === 0) {
    return ["spec needs a non-empty questions array"];
  }
  const seen = new Set();
  for (const q of spec.questions) {
    const where = `question "${q.name ?? "?"}"`;
    if (!q.name || typeof q.name !== "string") problems.push(`${where}: missing name`);
    if (seen.has(q.name)) problems.push(`${where}: duplicate name`);
    seen.add(q.name);
    if (!TYPES.has(q.type)) problems.push(`${where}: type must be predicate, choice or score`);
    if (!q.prompt) problems.push(`${where}: missing prompt`);
    if (q.type === "choice") {
      const n = q.options?.length ?? 0;
      if (n < 2 || n > 255) problems.push(`${where}: choice needs 2 to 255 options`);
    }
    if (q.type === "score" && (q.levels?.length ?? 0) < 2) problems.push(`${where}: score needs at least 2 levels`);
  }
  if (spec.questions.length > 1000) problems.push("more than 1,000 questions in one request");
  return problems;
}

// ---------------------------------------------------------------- normalize

/** Clamp, fill missing options with 0, and rescale so the values sum to 1. */
export function normalizeProbabilities(q, raw) {
  const values = optionValues(q);
  const out = {};
  let total = 0;
  for (const v of values) {
    const p = Number(raw?.[v]);
    out[v] = Number.isFinite(p) && p > 0 ? p : 0;
    total += out[v];
  }
  if (total <= 0) {
    for (const v of values) out[v] = 1 / values.length;
    total = 1;
  }
  for (const v of values) out[v] = round(out[v] / total);
  return out;
}

/**
 * The one answer shape every provider is mapped to. Confidence is the top
 * probability unless the provider reports its own. Note that this number is a
 * function of the probabilities: it adds no information of its own.
 */
export function makeAnswer(q, rawProbabilities, providerConfidence) {
  const probabilities = normalizeProbabilities(q, rawProbabilities);
  const [answer, top] = Object.entries(probabilities).reduce((a, b) => (b[1] > a[1] ? b : a));
  const confidence = Number.isFinite(providerConfidence) ? round(providerConfidence) : top;
  return { name: q.name, type: q.type, answer, probabilities, confidence };
}

const round = (x) => Math.round(x * 1000) / 1000;

/** Accept {a: 0.2}, [{value: "a", probability: 0.2}] or [0.2, ...] (in option order). */
export function probabilitiesFrom(q, raw) {
  const values = optionValues(q);
  if (Array.isArray(raw)) {
    const out = {};
    raw.forEach((item, i) => {
      if (typeof item === "number") out[values[i]] = item;
      else if (item && typeof item === "object") {
        const key = item.value ?? item.option ?? item.label ?? item.level ?? values[i];
        out[key] = item.probability ?? item.p ?? item.score;
      }
    });
    return out;
  }
  return raw ?? {};
}

// ---------------------------------------------------------------- mock

// FNV-1a then mulberry32: a small, seeded, reproducible noise source.
function hash32(text) {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}
export function gaussian(seedText) {
  let a = hash32(seedText);
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const u = Math.max(next(), 1e-9);
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * next());
}

const STOP = new Set(
  "a an and are as at be but by can do for from has have i if in is it its me my no not of on or our so that the this to was we what when where which who will with you your".split(" "),
);
const words = (text) => (text.toLowerCase().match(/[a-z0-9']+/g) ?? []).filter((w) => w.length > 2 && !STOP.has(w));

function countHits(text, keywords = []) {
  const lower = ` ${text.toLowerCase().replace(/[^a-z0-9:€$£' -]+/g, " ")} `;
  return keywords.reduce((n, k) => n + (lower.includes(` ${k.toLowerCase()} `) || (k.includes(" ") && lower.includes(k.toLowerCase())) ? 1 : 0), 0);
}

/** The part of a shared input a question is about: a "### [subject]" section. */
export function scopeFor(input, subject) {
  if (!subject) return input;
  const lines = input.split("\n");
  const start = lines.findIndex((l) => l.startsWith("### ") && l.includes(`[${subject}]`));
  if (start < 0) return input;
  const end = lines.findIndex((l, i) => i > start && l.startsWith("### "));
  return lines.slice(start, end < 0 ? undefined : end).join("\n");
}

const FACT = /\b\d{1,2}:\d{2}\b|[€$£]\s?\d+(?:\.\d+)?|\b\d+(?:\.\d+)?\s?(?:min|minutes|km|%)|\b[A-Z][A-Za-z0-9]*-[A-Za-z0-9-]+\b/g;

/** Facts (times, prices, durations, identifiers) in newer evidence that the page does not contain. */
export function novelFacts(input) {
  const [page, newer = ""] = input.split(/^=== NEWER EVIDENCE ===$/m);
  const known = new Set((page.match(FACT) ?? []).map((f) => f.replace(/\s/g, "")));
  return new Set((newer.match(FACT) ?? []).map((f) => f.replace(/\s/g, "")).filter((f) => !known.has(f))).size;
}

const softmax = (xs) => {
  const m = Math.max(...xs);
  const e = xs.map((x) => Math.exp(x - m));
  const s = e.reduce((a, b) => a + b, 0);
  return e.map((x) => x / s);
};

/**
 * A deterministic stand-in for a decision model: keyword and description
 * overlap, a temperature that makes some questions over- or under-confident,
 * and seeded noise. Good enough to rehearse the plumbing and give the
 * calibration exercises something to find. It is not a model.
 */
export function mockAnswer(q, item, seed) {
  const text = scopeFor(item.input, q.subject);
  const m = q.mock ?? {};
  const temperature = m.temperature ?? 1;
  const noise = (key) => (m.noise ?? 0.5) * gaussian(`${seed}|${item.id}|${q.name}|${key}`);
  if (q.type === "predicate") {
    let logit = (m.bias ?? -1.2) + 1.8 * countHits(text, q.keywords) - 2.2 * countHits(text, q.negativeKeywords);
    if (m.feature === "novel-facts") logit += 1.4 * novelFacts(text);
    const p = 1 / (1 + Math.exp(-(logit / temperature + noise("yes"))));
    return makeAnswer(q, { yes: p, no: 1 - p });
  }
  const options = q.type === "choice" ? q.options : q.levels;
  const textWords = new Set(words(text));
  let logits;
  if (m.feature === "novel-facts") {
    // Expected level rises with novel facts and change words; levels are ordered.
    // Change words count fully only when something new is actually stated.
    const novel = novelFacts(text);
    const signal = 0.9 * novel + 0.6 * countHits(text, q.keywords) * (novel > 0 ? 1 : 0.35);
    logits = options.map((_, k) => -((signal - 1.1 * k) ** 2) / 2);
  } else {
    logits = options.map((o) => {
      if (o.fallback) return m.fallbackBias ?? 0.9;
      const overlap = words(o.description ?? "").filter((w) => textWords.has(w)).length;
      return 1.6 * countHits(text, o.keywords) + 0.35 * overlap;
    });
  }
  const probs = softmax(logits.map((x, i) => x / temperature + noise(options[i].value)));
  return makeAnswer(q, Object.fromEntries(options.map((o, i) => [o.value, probs[i]])));
}

/** An LLM judge, mocked: one label, a verbal confidence that runs hot. */
export function mockJudgeAnswer(q, item, seed) {
  const base = mockAnswer({ ...q, mock: { ...q.mock, noise: (q.mock?.noise ?? 0.5) * 1.6 } }, { ...item, id: `${item.id}|judge` }, seed);
  const steps = [0.6, 0.7, 0.8, 0.9, 0.95];
  const said = steps.find((s) => s >= Math.min(0.95, base.confidence + 0.12)) ?? 0.95;
  return { ...base, probabilities: { [base.answer]: said }, confidence: said };
}

// ---------------------------------------------------------------- adapters

const estimateTokens = (text) => Math.ceil(text.length / 4);

function publicQuestion(q) {
  // Keywords, mock settings and subjects are rehearsal aids. Real providers
  // get the question, its options and their descriptions.
  const strip = (o) => ({ value: o.value, description: o.description });
  const out = { name: q.name, type: q.type, prompt: q.prompt };
  if (q.type === "choice") out.options = q.options.map(strip);
  if (q.type === "score") out.levels = q.levels.map(strip);
  return out;
}

async function postJson(url, headers, body) {
  const res = await fetch(url, {
    method: "POST",
    headers: { "content-type": "application/json", ...headers },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`HTTP ${res.status} from ${new URL(url).host}: ${text.slice(0, 300)}`);
  return JSON.parse(text);
}

/**
 * OpenAI Decisions API (preview): POST /v1/decisions with
 * { model, input, questions }. Answers come back in question order, each with
 * a probability (predicate) or per-option probabilities, plus a confidence.
 * Azure OpenAI exposes the same route under /openai/v1/decisions.
 */
export const openaiAdapter = {
  model: () => process.env.OPENAI_DECISION_MODEL ?? "gpt-6-luna",
  request(spec, item) {
    return {
      model: this.model(),
      input: [spec.instructions, item.input].filter(Boolean).join("\n\n"),
      questions: spec.questions.map(publicQuestion),
    };
  },
  parse(spec, json) {
    const answers = json.answers ?? json.output ?? json.data ?? [];
    return spec.questions.map((q, i) => {
      const a = answers.find((x) => x?.name === q.name) ?? answers[i] ?? {};
      const raw =
        q.type === "predicate" && typeof a.probability === "number"
          ? { yes: a.probability, no: 1 - a.probability }
          : probabilitiesFrom(q, a.probabilities);
      return makeAnswer(q, raw, a.confidence);
    });
  },
  async call(spec, item) {
    const azure = process.env.AZURE_OPENAI_ENDPOINT;
    const url = azure
      ? `${azure.replace(/\/$/, "")}/openai/v1/decisions`
      : `${(process.env.OPENAI_BASE_URL ?? "https://api.openai.com/v1").replace(/\/$/, "")}/decisions`;
    const headers = azure ? { "api-key": need("AZURE_OPENAI_API_KEY") } : { authorization: `Bearer ${need("OPENAI_API_KEY")}` };
    const json = await postJson(url, headers, this.request(spec, item));
    return { answers: this.parse(spec, json), usage: usageFrom(json.usage) };
  },
};

/**
 * Gemini Decision 2 (Gemini Decisions API, preview). Everything Gemini-specific
 * is in this one object: the route, the question encoding (yes/no,
 * single-select choice, rubric score) and the response parsing. The shapes
 * follow the preview documentation as we read it; check them against the
 * current docs before relying on this adapter.
 */
export const geminiAdapter = {
  model: () => process.env.GEMINI_DECISION_MODEL ?? "gemini-decision-2",
  request(spec, item) {
    const encode = (q) => {
      const options = (q.options ?? q.levels ?? []).map((o) => ({ value: o.value, description: o.description }));
      if (q.type === "predicate") return { id: q.name, yesNo: { question: q.prompt } };
      if (q.type === "choice") return { id: q.name, choice: { question: q.prompt, options } };
      return { id: q.name, score: { question: q.prompt, rubric: options } };
    };
    return {
      systemInstruction: spec.instructions ? { parts: [{ text: spec.instructions }] } : undefined,
      contents: [{ role: "user", parts: [{ text: item.input }] }],
      questions: spec.questions.map(encode),
    };
  },
  parse(spec, json) {
    const answers = json.answers ?? json.decisions ?? [];
    return spec.questions.map((q, i) => {
      const a = answers.find((x) => x?.id === q.name) ?? answers[i] ?? {};
      const raw =
        q.type === "predicate" && typeof (a.probability ?? a.yesProbability) === "number"
          ? { yes: a.probability ?? a.yesProbability, no: 1 - (a.probability ?? a.yesProbability) }
          : probabilitiesFrom(q, a.probabilities ?? a.optionProbabilities);
      return makeAnswer(q, raw, a.confidence);
    });
  },
  async call(spec, item) {
    const base = process.env.GEMINI_BASE_URL ?? "https://generativelanguage.googleapis.com/v1beta";
    const url = `${base.replace(/\/$/, "")}/models/${this.model()}:decide`;
    const json = await postJson(url, { "x-goog-api-key": need("GEMINI_API_KEY") }, this.request(spec, item));
    return { answers: this.parse(spec, json), usage: usageFrom(json.usageMetadata ?? json.usage) };
  },
};

/**
 * Claude, emulating a decision model with structured outputs: a JSON schema
 * that forces a probability for every option of every question. These are
 * self-reported numbers, not calibrated log-probabilities. Exercise 04 is how
 * you find out whether they mean anything.
 */
export const claudeAdapter = {
  model: (judge) => process.env[judge ? "JUDGE_CLAUDE_MODEL" : "DECIDE_CLAUDE_MODEL"] ?? (judge ? "claude-sonnet-5-5" : "claude-haiku-5-5"),
  schema(spec, judge) {
    const perQuestion = (q) => {
      const values = optionValues(q);
      if (judge) {
        return {
          type: "object",
          properties: { answer: { type: "string", enum: values }, confidence: { type: "integer" } },
          required: ["answer", "confidence"],
          additionalProperties: false,
        };
      }
      return {
        type: "object",
        properties: {
          probabilities: {
            type: "object",
            properties: Object.fromEntries(values.map((v) => [v, { type: "number" }])),
            required: values,
            additionalProperties: false,
          },
        },
        required: ["probabilities"],
        additionalProperties: false,
      };
    };
    return {
      type: "object",
      properties: Object.fromEntries(spec.questions.map((q) => [q.name, perQuestion(q)])),
      required: spec.questions.map((q) => q.name),
      additionalProperties: false,
    };
  },
  prompt(spec, item, judge) {
    const lines = spec.questions.map((q) => {
      const opts = q.type === "predicate" ? "yes | no" : (q.options ?? q.levels).map((o) => `${o.value} (${o.description})`).join("; ");
      return `- ${q.name} [${q.type}]: ${q.prompt}\n  options: ${opts}`;
    });
    const ask = judge
      ? "For each question, pick one option and say how confident you are that it is right, as an integer from 0 to 100."
      : "For each question, give a probability for every option. The probabilities of one question must sum to 1. Use the full range: say 0.55 when you are unsure, and 0.99 only when the evidence settles it.";
    return `<evidence>\n${item.input}\n</evidence>\n\nQuestions:\n${lines.join("\n")}\n\n${ask}`;
  },
  async call(spec, item, judge) {
    const { default: Anthropic } = await import("@anthropic-ai/sdk");
    const client = new Anthropic();
    const response = await client.beta.messages.create({
      model: this.model(judge),
      max_tokens: 8000,
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      system: spec.instructions,
      output_config: { effort: "low", format: { type: "json_schema", schema: this.schema(spec, judge) } },
      messages: [{ role: "user", content: this.prompt(spec, item, judge) }],
    });
    const text = response.content.filter((b) => b.type === "text").map((b) => b.text).join("");
    return {
      answers: this.parse(spec, JSON.parse(text), judge),
      usage: { inputTokens: response.usage.input_tokens, outputTokens: response.usage.output_tokens, estimated: false },
      model: response.model,
    };
  },
  parse(spec, json, judge) {
    return spec.questions.map((q) => {
      const a = json[q.name] ?? {};
      if (judge) {
        const c = Math.min(Math.max(Number(a.confidence) / 100, 0), 1);
        const ans = makeAnswer(q, { [a.answer]: 1 });
        return { ...ans, probabilities: { [ans.answer]: round(c) }, confidence: round(c) };
      }
      return makeAnswer(q, a.probabilities);
    });
  },
};

function usageFrom(u) {
  if (!u) return undefined;
  const inputTokens = u.input_tokens ?? u.inputTokens ?? u.promptTokenCount;
  const outputTokens = u.output_tokens ?? u.outputTokens ?? u.candidatesTokenCount ?? 0;
  return inputTokens === undefined ? undefined : { inputTokens, outputTokens, estimated: false };
}

function need(name) {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set`);
  return value;
}

// ---------------------------------------------------------------- run

export async function decideItem(provider, spec, item, { judge = false, seed = "reef" } = {}) {
  const started = Date.now();
  const estimate = () => ({
    inputTokens: estimateTokens(`${spec.instructions ?? ""}\n${item.input}\n${JSON.stringify(spec.questions.map(publicQuestion))}`),
    outputTokens: spec.questions.length * (judge ? 25 : 12),
    estimated: true,
  });
  if (provider === "mock") {
    const answers = spec.questions.map((q) => (judge ? mockJudgeAnswer(q, item, seed) : mockAnswer(q, item, seed)));
    return { answers, usage: estimate(), model: judge ? "mock-judge-1" : "mock-decider-1", latencyMs: 0 };
  }
  const adapter = { openai: openaiAdapter, gemini: geminiAdapter, claude: claudeAdapter }[provider];
  if (!adapter) throw new Error(`unknown provider "${provider}" (mock, openai, gemini, claude)`);
  if (judge && provider !== "claude") throw new Error("--judge runs on claude or mock");
  const result = await adapter.call(spec, item, judge);
  return { model: result.model ?? adapter.model(judge), ...result, usage: result.usage ?? estimate(), latencyMs: Date.now() - started };
}

function parseArgs(argv) {
  const args = { jsonl: false, judge: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const value = () => argv[++i];
    if (a === "--spec") args.spec = value();
    else if (a === "--spec-ref") args.specRef = value();
    else if (a === "--provider") args.provider = value();
    else if (a === "--id") args.id = value();
    else if (a === "--jsonl") args.jsonl = true;
    else if (a === "--judge") args.judge = true;
    else if (a === "--help" || a === "-h") args.help = true;
    else throw usage(`unknown argument ${a}`);
  }
  return args;
}

function usage(message) {
  const err = new Error(message);
  err.exitCode = 2;
  return err;
}

const HELP = `decide --spec <file> [--spec-ref <ref>] [--provider mock|openai|gemini|claude] [--jsonl] [--judge] [--id <id>]

Reads evidence on stdin (plain text, or JSONL of {id, input} with --jsonl) and
prints one JSON line per item with normalized answers.
Environment: DECIDE_PROVIDER, DECIDE_SEED, DECIDE_CONCURRENCY.`;

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.help) return console.log(HELP);
  if (!args.spec) throw usage("--spec is required");
  const spec = JSON.parse(readFileSync(args.spec, "utf8"));
  const problems = validateSpec(spec);
  if (problems.length) throw usage(`invalid spec ${args.spec}:\n  ${problems.join("\n  ")}`);
  const provider = args.provider ?? process.env.DECIDE_PROVIDER ?? "mock";
  const seed = process.env.DECIDE_SEED ?? "reef";
  const specRef = args.specRef ?? `${spec.id ?? "spec"}@${spec.version ?? 0}`;
  const stdin = readFileSync(0, "utf8");
  const items = args.jsonl
    ? stdin.split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l))
    : [{ id: args.id ?? "stdin", input: stdin }];

  const results = new Array(items.length);
  const limit = Math.max(1, Number(process.env.DECIDE_CONCURRENCY ?? 4));
  let next = 0;
  let failed = 0;
  async function worker() {
    while (next < items.length) {
      const i = next++;
      const item = items[i];
      try {
        const r = await decideItem(provider, spec, item, { judge: args.judge, seed });
        results[i] = { id: item.id, provider, model: r.model, spec: specRef, mode: args.judge ? "judge" : "decision", answers: r.answers, usage: r.usage, latencyMs: r.latencyMs };
      } catch (err) {
        failed++;
        results[i] = { id: item.id, provider, error: String(err.message ?? err) };
        process.stderr.write(`decide: ${item.id}: ${err.message ?? err}\n`);
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  for (const r of results) process.stdout.write(`${JSON.stringify(r)}\n`);
  if (items.length > 0 && failed === items.length) process.exitCode = 1;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  main().catch((err) => {
    process.stderr.write(`decide: ${err.message}\n`);
    process.exit(err.exitCode ?? 1);
  });
}
