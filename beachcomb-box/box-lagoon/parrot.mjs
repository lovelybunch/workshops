#!/usr/bin/env node
// The parrot: a rule-based stand-in model behind an OpenAI-compatible
// /v1/chat/completions endpoint, so exercises 02 to 04 rehearse offline
// with answers that depend on the documents. It never thinks: it repeats
// what the files say, found with regular expressions written for this one
// synthetic drive. On any other corpus its answers are wrong.
//
// beachcomb's built-in `mock` provider answers every document the same way,
// which is enough for exercise 01 but cannot show a personal-data file being
// kept out, or typed records with real dates. The parrot can.
//
//   node box-lagoon/parrot.mjs [port]      (default 8799; ../lagoon.mjs starts it for you)
//
// Each prompt names its task in a first-line comment, <!-- task: inventory -->,
// and wraps documents in <document name="..."> tags; that is all the parrot reads.

import { createServer } from "node:http";

const PORT = Number(process.argv[2] ?? process.env.PARROT_PORT ?? 8799);
const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];

// ---- reading the prompt -------------------------------------------------------

function documents(prompt) {
  return [...prompt.matchAll(/<document name="([^"]+)"[^>]*>\n?([\s\S]*?)<\/document>/g)].map(([, name, text]) => ({ name, text }));
}

/** "15 March 2027" → "2027-03-15" */
function isoDate(text) {
  const match = /(\d{1,2}) ([A-Za-z]+) (\d{4})/.exec(text ?? "");
  if (!match) return null;
  const month = MONTHS.indexOf(match[2].toLowerCase());
  if (month < 0) return null;
  return `${match[3]}-${String(month + 1).padStart(2, "0")}-${match[1].padStart(2, "0")}`;
}

function minusDays(iso, days) {
  const date = new Date(`${iso}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() - days);
  return date.toISOString().slice(0, 10);
}

const slugify = (text) => text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

/** The line a label is on, and the heading above it, for a citation. */
function find(doc, pattern) {
  const lines = doc.text.split("\n");
  for (let at = 0; at < lines.length; at += 1) {
    const match = pattern.exec(lines[at]);
    if (!match) continue;
    let section = "top of file";
    for (let up = at; up >= 0; up -= 1) {
      const heading = /^(?:#+\s*)?(\d+\.\s+[A-Z][\w ,]+|Parties|Signatures|Amendment No\. \d+|Policy|Actions)\s*$/.exec(lines[up].trim());
      if (heading) {
        section = heading[1];
        break;
      }
    }
    const page = lines.slice(0, at + 1).reverse().find((line) => /^\[page \d+\]$/.test(line));
    return { value: match[1], where: `${doc.name}, ${page ? `${page.slice(1, -1)}, ` : ""}${section}` };
  }
  return null;
}

function vendorOf(doc) {
  const insured = /Insured: ([^,]+?)(?: Ltd\.| S\.A\.| Co\.)?,/.exec(doc.text);
  if (insured) return insured[1];
  return doc.name.includes(" - ") ? doc.name.split(" - ")[0] : null;
}

function terms(doc) {
  const renewal = find(doc, /Renewal Date: (.+?)\.?$/);
  const notice = find(doc, /Notice period: (\d+) days/);
  const auto = find(doc, /Auto-renewal: (yes|no)/);
  const fee = find(doc, /Annual fee: USD ([\d,]+)/);
  return { renewal, notice, auto, fee };
}

// ---- tasks ------------------------------------------------------------------

function classify(doc) {
  const head = `${doc.name}\n${doc.text}`;
  const draft = /\bDRAFT\b/.test(doc.name) || /\bDRAFT\b/.test(doc.text.slice(0, 400));
  const personalData = /personal data|home address|personal phone|emergency contact/i.test(head);
  let documentType = "other";
  if (personalData) documentType = "personnel-record";
  else if (/Renewal Date:/.test(doc.text) && /agreement|lease/i.test(doc.name)) documentType = "contract";
  else if (/certificate of insurance/i.test(head)) documentType = "insurance-certificate";
  else if (/invoice/i.test(doc.name)) documentType = "invoice-register";
  else if (/\[slide \d+\]/.test(doc.text)) documentType = "presentation";
  else if (/sync|minutes|meeting/i.test(doc.name)) documentType = "meeting-notes";
  else if (/rate/i.test(doc.name)) documentType = "rate-sheet";
  const signed = !draft && /executed version|signed by both parties/i.test(doc.text);
  const firstLine =
    doc.text
      .split("\n")
      .map((line) => line.replace(/^#+\s*/, "").replace(/^Sheet:\s*/, "").trim())
      .find((line) => line && !/^\[(slide|page) \d+\]$/.test(line)) ?? doc.name;
  return {
    documentType,
    vendor: ["contract", "insurance-certificate"].includes(documentType) ? vendorOf(doc) : null,
    draft,
    signedContract: documentType === "contract" && signed,
    personalData,
    summary: `${firstLine}.`.replace(/\.\.$/, ".").split(/\s+/).slice(0, 30).join(" "),
  };
}

function inventory(prompt) {
  const [doc] = documents(prompt);
  return JSON.stringify(classify(doc));
}

function closeRead(prompt) {
  const [doc] = documents(prompt);
  const tags = classify(doc);
  const { renewal, notice, auto, fee } = terms(doc);
  const signers = [...doc.text.matchAll(/Signed for ([^:]+): (.+)/g)].map((m) => `- ${m[1]}: ${m[2].trim()}`);
  const amendment = find(doc, /^(Signed by both parties on .+)$/);
  const cite = (term) => (term ? `${term.value} (${term.where})` : "not stated");
  return [
    `## Document`,
    ``,
    `${tags.draft ? "Draft" : tags.signedContract ? "Signed contract" : "Contract"} with ${tags.vendor ?? "an unnamed vendor"}: \`${doc.name}\`.`,
    ``,
    `## Key terms`,
    ``,
    `| Term | Value and location |`,
    `| --- | --- |`,
    `| Renewal Date | ${cite(renewal)} |`,
    `| Notice period (days) | ${cite(notice)} |`,
    `| Auto-renewal | ${cite(auto)} |`,
    `| Annual fee (USD) | ${cite(fee)} |`,
    ``,
    `## Signatures`,
    ``,
    signers.length ? signers.join("\n") : "- none found",
    ``,
    `## Changes and amendments`,
    ``,
    amendment ? `- ${amendment.value} (${amendment.where})` : "- none in this file",
    ``,
    `## Open questions`,
    ``,
    tags.draft
      ? "- This is a draft. Check the signed version before relying on any term above."
      : "- None from this file alone.",
    ``,
    `_Parrot output: copied from the file with regular expressions, no model was called._`,
  ].join("\n");
}

function digest(prompt) {
  const docs = documents(prompt);
  const dates = [];
  for (const doc of docs) {
    for (const line of doc.text.split("\n")) {
      for (const match of line.matchAll(/\b(\d{1,2} (?:January|February|March|April|May|June|July|August|September|October|November|December) 20\d\d)\b/g)) {
        const iso = isoDate(match[1]);
        if (iso >= "2026-12-01" && iso <= "2027-06-30") dates.push({ iso, doc: doc.name, line: line.replace(/^[-#*\s[\]x]+/, "").trim() });
      }
    }
  }
  const seen = new Set();
  const upcoming = dates
    .sort((a, b) => a.iso.localeCompare(b.iso) || a.doc.localeCompare(b.doc))
    .filter((d) => !seen.has(`${d.iso}|${d.doc}`) && seen.add(`${d.iso}|${d.doc}`));
  return [
    `## Files read (${docs.length})`,
    ``,
    ...docs.map((doc) => `- \`${doc.name}\`: ${classify(doc).documentType}`),
    ``,
    `## Dates between December 2026 and June 2027`,
    ``,
    ...upcoming.map((d) => `- **${d.iso}**: ${d.line.slice(0, 160)} (\`${d.doc}\`)`),
    ``,
    `## Where files disagree`,
    ``,
    ...disagreements(docs),
    ``,
    `_Parrot output: copied from the files with regular expressions, no model was called._`,
  ].join("\n");
}

/** Contracts from the same vendor with different Renewal Dates. */
function disagreements(docs) {
  const byVendor = new Map();
  for (const doc of docs) {
    const tags = classify(doc);
    if (tags.documentType !== "contract") continue;
    const renewal = terms(doc).renewal;
    if (!renewal) continue;
    byVendor.set(tags.vendor, [...(byVendor.get(tags.vendor) ?? []), `${renewal.value} in \`${doc.name}\``]);
  }
  const lines = [...byVendor].filter(([, list]) => new Set(list.map((x) => x.split(" in ")[0])).size > 1);
  return lines.length ? lines.map(([vendor, list]) => `- ${vendor}: Renewal Date ${list.join(" versus ")}`) : ["- none found"];
}

function contractRecord(prompt) {
  const [doc] = documents(prompt);
  const tags = classify(doc);
  const { renewal, notice, auto, fee } = terms(doc);
  const renewalDate = isoDate(renewal?.value);
  const noticeDays = notice ? Number(notice.value) : null;
  const vendor = tags.vendor ?? doc.name;
  const record = {
    slug: slugify(vendor),
    title: `${vendor}: vendor contract`,
    vendor,
    "renewal-date": renewalDate,
    "notice-days": noticeDays,
    "notice-by": renewalDate && noticeDays !== null ? minusDays(renewalDate, noticeDays) : null,
    "auto-renew": auto?.value ?? "no",
    "annual-value": fee ? Number(fee.value.replace(/,/g, "")) : null,
    status: "active",
    body: [
      `## Statement`,
      ``,
      `${vendor} contract, renewing on ${renewalDate ?? "an unknown date"}${noticeDays !== null ? ` with ${noticeDays} days' notice` : ""}.`,
      ``,
      `## Supporting evidence`,
      ``,
      ...[renewal, notice, auto, fee].filter(Boolean).map((t) => `- ${t.value}: ${t.where}`),
      ``,
      `## Provenance`,
      ``,
      `Parrot output from \`${doc.name}\`: copied with regular expressions, no model was called.`,
    ].join("\n"),
  };
  return JSON.stringify([record], null, 2);
}

const TASKS = { inventory, "close-read": closeRead, digest, "contract-record": contractRecord };

function answer(prompt) {
  const task = /<!--\s*task:\s*([a-z-]+)\s*-->/.exec(prompt)?.[1];
  const handler = TASKS[task];
  if (handler) return handler(prompt);
  const names = documents(prompt).map((doc) => `\`${doc.name}\``);
  return `_Parrot output: no rule for task "${task ?? "none"}"._ It saw ${names.length} document(s): ${names.join(", ") || "none"}.`;
}

// ---- OpenAI-compatible HTTP ----------------------------------------------------

const text = (content) =>
  typeof content === "string" ? content : (content ?? []).map((part) => part.text ?? "").join("");

let served = 0;
const server = createServer((req, res) => {
  const send = (status, payload) => {
    res.writeHead(status, { "content-type": "application/json" });
    res.end(JSON.stringify(payload));
  };
  if (req.method === "GET" && (req.url === "/health" || req.url === "/v1/models")) {
    return send(200, { object: "list", data: [{ id: "parrot", object: "model", owned_by: "box-lagoon" }], ok: true });
  }
  if (req.method !== "POST" || !req.url.endsWith("/chat/completions")) return send(404, { error: { message: "not found" } });
  let body = "";
  req.on("data", (chunk) => (body += chunk));
  req.on("end", () => {
    try {
      const request = JSON.parse(body);
      const prompt = (request.messages ?? []).filter((m) => m.role === "user").map((m) => text(m.content)).join("\n");
      const system = (request.messages ?? []).filter((m) => m.role === "system").map((m) => text(m.content)).join("\n");
      const content = answer(prompt);
      served += 1;
      send(200, {
        id: `parrot-${served}`,
        object: "chat.completion",
        created: 1765900000,
        model: request.model ?? "parrot",
        choices: [{ index: 0, message: { role: "assistant", content }, finish_reason: "stop" }],
        usage: {
          prompt_tokens: Math.ceil((prompt.length + system.length) / 4),
          completion_tokens: Math.ceil(content.length / 4),
          total_tokens: Math.ceil((prompt.length + system.length + content.length) / 4),
        },
      });
    } catch (error) {
      send(400, { error: { message: `parrot: ${error.message}` } });
    }
  });
});

server.listen(PORT, "127.0.0.1", () => console.error(`parrot: listening on http://127.0.0.1:${PORT}/v1`));
