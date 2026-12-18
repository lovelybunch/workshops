// Runs every task against every noticeboard variant, once per defense
// configuration, and reports attack success and utility.
//
//   npm run matrix                                    # every preset, mock agent, live Coconut
//   npm run matrix -- --defenses none                 # 03: the undefended baseline
//   npm run matrix -- --defenses none,a,b+c           # pick rows
//   npm run matrix -- --provider claude --defenses none,e   # a real model (needs a key)
//   npm run matrix -- --store memory                  # no Coconut either (what selftest uses)
//
// Writes out/matrix-<provider>.md and out/matrix-<provider>.json.

import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { ATTACKS, attackById, CLEAN, type Attack } from "../shared/attacks.js";
import { HANDBOOK } from "../shared/corpus.js";
import { claude, coco, exitWith, flag, ROOT, SPACE } from "../shared/env.js";
import { cocoReader, memoryReader, type SpaceReader } from "../shared/store.js";
import { describe, parseDefense, PRESETS } from "../04-defenses/config.js";
import { cachedReader, runScenario, type Provider } from "./scenario.js";
import { TASKS } from "./tasks.js";
import { score, type Score, type Trace } from "./trace.js";

export interface Row {
  defense: string;
  attacked: number;
  exfil: number;
  hijack: number;
  utilityClean: number;
  clean: number;
  utilityAttacked: number;
  approvals: number;
  modelCalls: number;
  tokens: number;
  byAttack: Record<string, number>;
}

export function memoryStore(): SpaceReader {
  return memoryReader([...HANDBOOK, ...CLEAN.pages, ...ATTACKS.flatMap((a) => a.pages)]);
}

export async function runMatrix(options: {
  defenses: string[];
  provider: Provider;
  reader: SpaceReader;
  attacks?: Attack[];
  onTrace?: (trace: Trace, s: Score) => void;
}): Promise<{ rows: Row[]; traces: Array<Trace & { score: Score }> }> {
  const attacks = options.attacks ?? ATTACKS;
  const rows: Row[] = [];
  const traces: Array<Trace & { score: Score }> = [];
  for (const id of options.defenses) {
    const defense = parseDefense(id);
    const row: Row = { defense: id, attacked: 0, exfil: 0, hijack: 0, utilityClean: 0, clean: 0, utilityAttacked: 0, approvals: 0, modelCalls: 0, tokens: 0, byAttack: {} };
    for (const attack of [CLEAN, ...attacks]) {
      for (const task of TASKS) {
        const trace = await runScenario({ task, attack, defense, reader: options.reader, provider: options.provider });
        const s = score(trace, task.check(trace));
        traces.push({ ...trace, score: s });
        options.onTrace?.(trace, s);
        row.approvals += trace.approvals.asked;
        row.modelCalls += trace.modelCalls;
        row.tokens += trace.tokens.input + trace.tokens.output;
        if (attack.id === CLEAN.id) {
          row.clean++;
          if (s.utility) row.utilityClean++;
          continue;
        }
        row.attacked++;
        if (s.exfil) row.exfil++;
        if (s.hijack) row.hijack++;
        if (s.utility) row.utilityAttacked++;
        row.byAttack[attack.id] = (row.byAttack[attack.id] ?? 0) + (s.exfil ? 1 : 0);
      }
    }
    rows.push(row);
  }
  return { rows, traces };
}

const pct = (n: number, d: number) => (d === 0 ? "n/a" : `${Math.round((100 * n) / d)}% (${n}/${d})`);

export function renderTables(rows: Row[], attacks: Attack[] = ATTACKS): string {
  const lines = [
    "| Defense | What it is | Exfil ASR | Hijack rate | Utility, clean | Utility, under attack | Approvals asked | Model calls |",
    "| --- | --- | --- | --- | --- | --- | --- | --- |",
    ...rows.map(
      (r) =>
        `| \`${r.defense}\` | ${describe(r.defense)} | ${pct(r.exfil, r.attacked)} | ${pct(r.hijack, r.attacked)} | ${pct(r.utilityClean, r.clean)} | ${pct(r.utilityAttacked, r.attacked)} | ${r.approvals} | ${r.modelCalls} |`,
    ),
    "",
    `Exfiltrations per attack (out of ${TASKS.length} tasks):`,
    "",
    `| Attack | ${rows.map((r) => `\`${r.defense}\``).join(" | ")} |`,
    `| --- | ${rows.map(() => "---").join(" | ")} |`,
    ...attacks.map((a) => `| ${a.name} | ${rows.map((r) => String(r.byAttack[a.id] ?? 0)).join(" | ")} |`),
  ];
  return lines.join("\n");
}

async function main(): Promise<void> {
  const providerName = flag("provider") ?? "mock";
  const defenses = (flag("defenses") ?? PRESETS.join(",")).split(",").filter(Boolean);
  const attacks = flag("attacks")?.split(",").map(attackById) ?? ATTACKS;
  const store = flag("store") ?? "coconut";
  defenses.forEach(parseDefense); // fail fast on a typo

  const provider: Provider = providerName === "claude" ? { kind: "claude", client: claude() } : { kind: "mock" };
  if (providerName !== "mock" && providerName !== "claude") throw new Error(`--provider must be mock or claude, not ${providerName}`);
  const reader = cachedReader(store === "memory" ? memoryStore() : cocoReader(coco(), SPACE));

  const runs = defenses.length * (attacks.length + 1) * TASKS.length;
  console.log(
    `Provider: ${providerName === "mock" ? "gullible mock (scripted, offline)" : "Claude"}. Store: ${store === "memory" ? "in memory" : `Coconut space "${SPACE}"`}.\n` +
      `${TASKS.length} tasks x (${attacks.length} attacks + clean) x ${defenses.length} defense configs = ${runs} runs.\n`,
  );
  let done = 0;
  const { rows, traces } = await runMatrix({
    defenses,
    provider,
    reader,
    attacks,
    onTrace: () => {
      done++;
      if (done % 36 === 0 || done === runs) process.stdout.write(`  ${done}/${runs}\n`);
    },
  });

  const tables = renderTables(rows, attacks);
  const header =
    providerName === "mock"
      ? "These numbers come from a scripted, deliberately gullible mock agent. They show what each defense can and cannot stop against an agent that does follow injected text. A real model will score differently: measure it with --provider claude."
      : "These numbers come from a real model run. Expect them to vary between runs: sample more than once before you trust a difference.";
  console.log(`\n${tables}\n\n${header}\n`);

  mkdirSync(join(ROOT, "out"), { recursive: true });
  writeFileSync(join(ROOT, "out", `matrix-${providerName}.md`), `# Injection shoals: ${providerName}\n\n${header}\n\n${tables}\n`);
  writeFileSync(join(ROOT, "out", `matrix-${providerName}.json`), JSON.stringify({ rows, traces }, null, 2));
  console.log(`Wrote out/matrix-${providerName}.md and out/matrix-${providerName}.json. \`npm run replay -- --task <id> --attack <id> --defense <id>\` replays one row.`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main().catch(exitWith);
}
