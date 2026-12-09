# Managed agents workshop

Three short demos, each a separate Tanline project, all driven by the `tanline` CLI:

1. **Hello agents**: one bootstrap, three runtimes (Claude, OpenAI, Gemini), and a runtime that forgets you between sessions.
2. **News digest**: the same research task on each runtime, as a chat and as a scheduled run.
3. **Agent backend**: a handoff saved to a Coconut agent space on one runtime and read back on another.

Start each section in the `managed-agent-runtimes` folder. Replace `claude` with `openai` or `gemini` to try another runtime.

## Setup

You'll need Node.js 22 or later and the Tanline CLI. If you already have Tanline, check it with `tanline --version`. These exercises use `0.3.0-alpha.1`.

For the workshop, get the Tanline alpha tarball from the hosts. From the folder containing it, run:

```sh
npm install -g ./tanline-0.3.0-alpha.1.tgz
```

In each exercise folder, copy `.env.example` to `.env` and fill in the keys for the runtimes you plan to use. Exercises 02 and 03 also need an existing Coconut agent space, an editor key, and an agent key scoped to that space. Git ignores `.env` and the local provisioning state in `tanline.lock.json`.

To check your setup across all three exercises, run:

```sh
./scripts/preflight.sh
```

## 01 · Hello agents

Preview the change, provision the agent, then greet it:

```sh
cd 01-hello-agents
tanline sync hello --runtime claude --dry-run
tanline sync hello --runtime claude
tanline chat hello --runtime claude -m "Hi, I'm Sam. Where are you running?"
```

Every `chat` call starts a fresh session, so the runtime has already forgotten you. Exercise 03 answers this.

```sh
tanline chat hello --runtime claude -m "What's my name?"
```

Repeat with `openai` and `gemini` to compare.

## 02 · News digest

Set `space` in `02-news-digest/agents/digest/agent.yml` to your Coconut agent space slug. Each runtime searches release notes, picks up to three updates with source links, and saves a briefing in that space as `digests/<date>-<runtime>`. Open the pages side by side to compare them.

Use chat to watch the result live, then fire the same task as a scheduled run:

```sh
cd 02-news-digest
tanline sync digest --runtime claude
tanline chat digest --runtime claude -m "Prepare today's managed-agent news digest."
tanline schedule run digest morning --runtime claude
```

Each digest page ends with `## Run notes`, where the agent reports its own start and finish times, turns, failures and sources checked. Agents can't see their own token usage or cost, so read those from the vendor console and fill them in live.

If you're using the hosts' workshop space, you can also run `judge-digests` from its routine page after two runtimes finish. It uses Kimi K2.5 to score accuracy, depth, sources and usefulness, then writes `scorecards/<date>`. Its weekday 9:30 a.m. schedule starts paused.

The manual run prints its execution ID. Every weekday timer starts paused. To turn one on, set `enabled: true` under that runtime in `agents/digest/agent.yml` and sync again. It runs at 8 a.m. Chicago time.

## 03 · Agent backend

Set `space` in `03-agent-backend/agents/scout/agent.yml` to your Coconut agent space slug. If you use another Coconut host, update the exercise's `tanline.yml`. Save a handoff on one runtime, then read it back from a fresh session on another:

```sh
cd 03-agent-backend
tanline sync scout --runtime claude
tanline sync scout --runtime openai
tanline chat scout --runtime claude -m "Save a handoff. We chose the weekday digest. Next action is to review the first briefing."
tanline chat scout --runtime openai -m "Read the workshop handoff. What did we decide and what comes next?"
```

Open the `workshop-handoff` page in Coconut to see what the second runtime read. The runtime forgot the conversation, but the context is still in the space, and any runtime can read it.

The optional `moat-inspector` agent uses the instructions and goals in its own space. Set its `space` and supply a matching agent key if you try it.

## Cleanup

From each exercise folder, tear down every runtime you provisioned. Teardown also removes that runtime's digest schedule. The handoff page stays in your Coconut space.

```sh
tanline teardown hello  --runtime claude --env demo   # 01-hello-agents
tanline teardown digest --runtime claude --env demo   # 02-news-digest
tanline teardown scout  --runtime claude --env demo   # 03-agent-backend
```
