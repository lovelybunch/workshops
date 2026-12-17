#!/usr/bin/env node
// Box Lagoon: a local stand-in for Box's remote MCP server, over a folder of
// synthetic files. It is NOT Box. It borrows the tool names Box documents
// (list_folder_content_by_folder_id, get_file_content, ...) so a beachcomb
// `mcp` mapping can be rehearsed offline, but the argument names and result
// shapes below are our guess, modelled on the Box REST API. Run
// `npm run box-tools` against your real Box connection and adjust the
// mapping in beachcomb.yml to what it reports.
//
//   node box-lagoon/server.mjs [drive-folder]
//
// The folder defaults to .lagoon/drive in the workshop, seeded from
// box-lagoon/drive on first start (exercise 04 changes the copy, never the
// committed files). Speaks MCP over stdio; logs go to stderr.

import { createHash } from "node:crypto";
import { cpSync, existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
// Box extracts text on its side; the stand-in borrows beachcomb's own
// extractor for that. Box's real output for a spreadsheet or a deck will
// be formatted differently.
import { extractText, isSupported } from "beachcomb/dist/extract.js";
import { z } from "zod";

const HERE = dirname(fileURLToPath(import.meta.url));
const WORKSHOP = resolve(HERE, "..");
const SEED = join(HERE, "drive");
const ROOT = resolve(process.argv[2] ?? join(WORKSHOP, ".lagoon", "drive"));

/** The lagoon is shallow on purpose: at most this many entries a page, so paging gets exercised. */
const PAGE_MAX = 4;
/** Box's get_file_content handles files under 50 MB; so does the stand-in. */
const MAX_BYTES = 50 * 1024 * 1024;

if (!existsSync(ROOT)) {
  if (resolve(ROOT) !== join(WORKSHOP, ".lagoon", "drive")) {
    console.error(`box-lagoon: ${ROOT} does not exist`);
    process.exit(1);
  }
  cpSync(SEED, ROOT, { recursive: true });
  console.error(`box-lagoon: seeded ${ROOT} from box-lagoon/drive`);
}

// ---- the drive as Box-shaped items ----------------------------------------

/** Box IDs are numeric strings. Ours come from the path, so they survive edits and copies. */
function boxId(path) {
  if (path === "") return "0";
  const hex = createHash("sha256").update(path).digest("hex").slice(0, 12);
  return String(100000000000 + (Number.parseInt(hex, 16) % 899999999999));
}

function item(path) {
  const full = join(ROOT, path);
  const stat = statSync(full);
  const name = path.split("/").pop();
  const parentPath = path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "";
  const base = {
    type: stat.isDirectory() ? "folder" : "file",
    id: boxId(path),
    name,
    modified_at: stat.mtime.toISOString(),
    parent: { type: "folder", id: boxId(parentPath), name: parentPath.split("/").pop() || "All Files" },
  };
  if (stat.isDirectory()) return base;
  const bytes = readFileSync(full);
  const dot = name.lastIndexOf(".");
  return {
    ...base,
    size: stat.size,
    sha1: createHash("sha1").update(bytes).digest("hex"),
    extension: dot > 0 ? name.slice(dot + 1).toLowerCase() : "",
  };
}

/** Every path in the drive, keyed by Box-style ID. */
function index() {
  const byId = new Map([["0", ""]]);
  const walk = (dir) => {
    for (const entry of readdirSync(join(ROOT, dir), { withFileTypes: true })) {
      if (entry.name.startsWith(".")) continue;
      const path = dir ? `${dir}/${entry.name}` : entry.name;
      byId.set(boxId(path), path);
      if (entry.isDirectory()) walk(path);
    }
  };
  walk("");
  return byId;
}

function children(folderPath) {
  return readdirSync(join(ROOT, folderPath), { withFileTypes: true })
    .filter((entry) => !entry.name.startsWith("."))
    .map((entry) => item(folderPath ? `${folderPath}/${entry.name}` : entry.name))
    .sort((a, b) => (a.type === b.type ? a.name.localeCompare(b.name) : a.type === "folder" ? -1 : 1));
}

// ---- MCP ---------------------------------------------------------------------

const json = (payload) => ({ content: [{ type: "text", text: JSON.stringify(payload, null, 2) }] });
const fail = (message) => ({ isError: true, content: [{ type: "text", text: message }] });

function lookup(id, kind) {
  const path = index().get(String(id));
  if (path === undefined) return { error: `not_found: no ${kind} with id ${id}` };
  const isFolder = path === "" || statSync(join(ROOT, path)).isDirectory();
  if ((kind === "folder") !== isFolder) return { error: `not_found: ${id} is not a ${kind}` };
  return { path };
}

const server = new McpServer({ name: "box-lagoon", version: "0.1.0" });

server.registerTool(
  "who_am_i",
  { description: "Stand-in for Box: the user the connection acts as." },
  async () =>
    json({ type: "user", id: "31337", name: "Lagoon Stand-in", login: "standin@example.invalid" }),
);

server.registerTool(
  "list_folder_content_by_folder_id",
  {
    description:
      "Stand-in for Box: files, folders and web links directly inside a folder (the root folder is \"0\"). " +
      `Paged with marker / next_marker; at most ${PAGE_MAX} entries a page.`,
    inputSchema: {
      folder_id: z.string().describe('Folder ID; "0" is the root'),
      limit: z.number().int().min(1).max(1000).optional().describe("Entries per page"),
      marker: z.string().optional().describe("next_marker from the previous page"),
    },
  },
  async ({ folder_id, limit, marker }) => {
    const found = lookup(folder_id, "folder");
    if (found.error) return fail(found.error);
    const all = children(found.path);
    const start = marker ? Number.parseInt(Buffer.from(marker, "base64url").toString(), 10) : 0;
    if (!Number.isInteger(start) || start < 0 || start > all.length) return fail("invalid marker");
    const size = Math.min(limit ?? 100, PAGE_MAX);
    const entries = all.slice(start, start + size);
    const next = start + size < all.length ? Buffer.from(String(start + size)).toString("base64url") : undefined;
    return json({ total_count: all.length, limit: size, entries, ...(next ? { next_marker: next } : {}) });
  },
);

server.registerTool(
  "search_files_keyword",
  {
    description: "Stand-in for Box: files whose name or text contains every keyword.",
    inputSchema: {
      query: z.string().describe("Keywords"),
      limit: z.number().int().min(1).max(200).optional(),
    },
  },
  async ({ query, limit }) => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    const entries = [];
    for (const path of index().values()) {
      if (path === "" || statSync(join(ROOT, path)).isDirectory()) continue;
      let haystack = path.toLowerCase();
      if (isSupported(path)) {
        haystack += ` ${(await extractText(path, readFileSync(join(ROOT, path)))).toLowerCase()}`;
      }
      if (words.every((word) => haystack.includes(word))) entries.push(item(path));
    }
    return json({ total_count: entries.length, entries: entries.slice(0, limit ?? 30) });
  },
);

server.registerTool(
  "get_file_content",
  {
    description:
      "Stand-in for Box: a file's text, extracted on the server (documents, spreadsheets, slides, PDFs). Files under 50 MB.",
    inputSchema: { file_id: z.string().describe("File ID") },
  },
  async ({ file_id }) => {
    const found = lookup(file_id, "file");
    if (found.error) return fail(found.error);
    const full = join(ROOT, found.path);
    if (statSync(full).size >= MAX_BYTES) return fail("file_too_large: text extraction handles files under 50 MB");
    if (!isSupported(found.path)) return fail(`unsupported_file_type: no text representation for ${found.path}`);
    try {
      const content = await extractText(found.path, readFileSync(full));
      console.error(`box-lagoon: read ${found.path}`);
      return json({ file_id: String(file_id), name: found.path.split("/").pop(), content_type: "text/markdown", content });
    } catch (error) {
      return fail(`extraction_failed: ${error.message}`);
    }
  },
);

server.registerTool(
  "get_file_details",
  { description: "Stand-in for Box: a file's metadata.", inputSchema: { file_id: z.string() } },
  async ({ file_id }) => {
    const found = lookup(file_id, "file");
    if (found.error) return fail(found.error);
    const path_collection = found.path
      .split("/")
      .slice(0, -1)
      .map((_, at, parts) => ({ type: "folder", id: boxId(parts.slice(0, at + 1).join("/")), name: parts[at] }));
    return json({ ...item(found.path), path_collection: { entries: [{ type: "folder", id: "0", name: "All Files" }, ...path_collection] } });
  },
);

server.registerTool(
  "get_folder_details",
  { description: "Stand-in for Box: a folder's metadata.", inputSchema: { folder_id: z.string() } },
  async ({ folder_id }) => {
    const found = lookup(folder_id, "folder");
    if (found.error) return fail(found.error);
    const name = found.path === "" ? "All Files" : found.path.split("/").pop();
    return json({ type: "folder", id: String(folder_id), name, item_collection: { total_count: children(found.path).length } });
  },
);

await server.connect(new StdioServerTransport());
console.error(`box-lagoon: serving ${relative(process.cwd(), ROOT) || "."}`);
