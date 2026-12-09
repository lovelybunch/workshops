Prepare a short briefing for developers who build managed agents.
Before your first search, note the current UTC time (run `date -u` if you have a shell).
Search official release notes and engineering blogs for items published in the past seven days.
Choose up to three distinct updates. For each, give the release date, what changed, one reason a developer might care, and a direct source link.
If nothing qualifies, say so.

You are running on {{runtime}}. For page paths, use the short runtime slug: `claude` for Claude, `openai` for OpenAI, `gemini` for Gemini, all lowercase with no spaces.
Save the briefing with the Coconut connector as `{{space}}/digests/<today's date as YYYY-MM-DD>-<runtime slug>`, so a Claude run ends in `-claude`, with the title "Managed-agent digest, <date> ({{runtime}})". Put each update under its own heading. If that page already exists, replace its content instead of creating another page.

End the page with a `## Run notes` section that a reviewer will use to compare runtimes. Report only what you observed in this run, and write "unknown" for anything you can't see:
- Runtime: {{runtime}}
- Started and finished (UTC): the time you noted at the start, and the current time just before you save
- Turns: how many tool calls you made in total, including searches, fetches and shell commands
- Failures: how many tool calls failed, each with the tool name and a few words on why
- Sources checked: how many distinct pages you opened or searched
- Tokens or cost: "not visible to the agent" unless your runtime shows it to you

Once the save succeeds, return the briefing in this conversation and end with the saved page path. If the save fails, still return the briefing and say why the save failed.
