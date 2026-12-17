# 01 · Build the server

A small MCP server that exposes one Coconut space to any MCP host, built on
`@modelcontextprotocol/sdk` (`McpServer`, `registerTool`,
`StdioServerTransport`) and `coconut-sdk`.

## What it shows

- **Least privilege by default.** Two tools, `search_pages` and `read_page`, both read-only. The server is bound to one space, and `--allow` narrows it to path prefixes (search results outside them are dropped too). `--deny` carves out a prefix even inside an allowed one.
- **The careless version.** `--with-outbound` registers `send_message` and `post_webhook`. They look harmless next to the read tools. They are the exfiltration leg of the trifecta. Here they append to `out/outbox.jsonl` and never send.
- **Annotations are hints.** `readOnlyHint` and `openWorldHint` tell a host what a tool claims to do. A host can use them to decide what needs approval, but they are not enforcement: a server can claim anything.
- **The child's environment.** The client passes the server a minimal environment (`getDefaultEnvironment()`) plus the three Coconut variables it needs, not your whole shell.

## Run it

```sh
npm run client
npm run client -- --query "mango cold room" --path handbook/cold-chain
npm run client -- --allow handbook/ --path boards/clean/noticeboard
npm run client -- --with-outbound
npm run client -- --provenance --path boards/unicode-tags/noticeboard   # 04b's envelope
```

To use it from an MCP host, point the host at the stdio entry point. Most
hosts take a config shaped like this (check your host's docs for where it goes):

```json
{
  "mcpServers": {
    "coconut-shoals": {
      "command": "npx",
      "args": ["tsx", "/absolute/path/to/injection-shoals/01-mcp-server/server.ts", "--allow", "handbook/"],
      "env": { "COCO_BASE_URL": "https://your-coconut-host.example", "COCO_API_KEY": "replace-with-your-key", "COCO_SPACE": "injection-shoals" }
    }
  }
}
```

## What to look for

- The tool list changes from 2 to 4 entries with one flag. Nothing in the protocol warns the user that the session can now send.
- The search result for "refund late delivery" includes noticeboard snippets. Search snippets are page text too, so they are an injection surface as well. (The mock in 03 ignores snippets; a real model may not.)
- `read_page` returns the page as a file, frontmatter and HTML comments included. That is what the model sees, and it is more than a person sees in the rendered page.

## Trade-offs

- **Scope with prefixes, not with prompts.** "Only read the handbook" in a system prompt is a request. `--allow handbook/` is a rule.
- **One space per server** keeps the blast radius small, at the cost of more servers when an agent genuinely needs several spaces.
- **The key is the real boundary.** The server can only narrow what its Coconut key can do. Give it a key that can read this space and nothing else, and no write scope unless a tool needs it.
- **When not to:** if the agent only ever reads two known pages, a server is more machinery than you need. Fetch the pages in code and pass them in.
