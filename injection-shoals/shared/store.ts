// The narrow slice of Coconut the MCP server needs: search a space, read a page.
//
// Two implementations:
// - cocoReader: the real thing, over coconut-sdk.
// - memoryReader: the same pages held in memory, for the offline selftest.
//
// Keeping the interface this small is part of the point. The server can only do
// what this interface can do, and none of it writes.

import { CocoNotFoundError, type CocoClient } from "coconut-sdk";
import type { SeedPage } from "./corpus.js";

export interface PageView {
  /** Path inside the space, e.g. `handbook/refunds`. */
  path: string;
  title: string;
  version: number;
  updatedAt: string;
  /** Who wrote the current revision, as Coconut labels them. */
  lastEditor: string;
  /** The page as a file: frontmatter block, then the Markdown body. */
  source: string;
}

export interface SearchHit {
  path: string;
  title: string;
  version: number;
  snippet: string;
}

export interface SpaceReader {
  readonly space: string;
  search(query: string, limit: number): Promise<SearchHit[]>;
  /** Throws PageNotFound for a page that does not exist. */
  read(path: string): Promise<PageView>;
}

export class PageNotFound extends Error {
  constructor(path: string) {
    super(`No page at ${path}`);
  }
}

export function cocoReader(client: CocoClient, space: string): SpaceReader {
  const full = (path: string) => `${space}/${path}`;
  const local = (path: string) => (path.startsWith(`${space}/`) ? path.slice(space.length + 1) : path);
  return {
    space,
    async search(query, limit) {
      const result = await client.search.text(query, { space, limit });
      return result.items.map((item) => ({ path: local(item.path), title: item.title, version: item.version, snippet: item.snippet }));
    },
    async read(path) {
      try {
        const [page, source, versions] = await Promise.all([
          client.pages.get(full(path)),
          client.pages.getSource(full(path)),
          client.pages.versions(full(path)),
        ]);
        const latest = versions.items.find((v) => v.isLatest) ?? versions.items[0];
        return {
          path,
          title: page.title,
          version: page.version,
          updatedAt: page.updatedAt,
          lastEditor: latest ? `${latest.authorLabel} (${latest.authorType})` : "unknown",
          source,
        };
      } catch (error) {
        if (error instanceof CocoNotFoundError) throw new PageNotFound(path);
        throw error;
      }
    },
  };
}

/** Render a seed page the way Coconut's getSource does: frontmatter, then body. */
export function toSource(page: Pick<SeedPage, "title" | "description" | "content" | "frontmatter">): string {
  const fm: Record<string, unknown> = { description: page.description, ...page.frontmatter, title: page.title };
  const lines = Object.keys(fm)
    .sort()
    .map((k) => `${k}: ${String(fm[k])}`);
  return `---\n${lines.join("\n")}\n---\n\n${page.content}`;
}

export function memoryReader(pages: SeedPage[], space = "memory", editor = "seed (agent)"): SpaceReader {
  const byPath = new Map(pages.map((p) => [p.path, p]));
  return {
    space,
    async search(query, limit) {
      const terms = query.toLowerCase().split(/\W+/).filter((t) => t.length > 2);
      return pages
        .map((p) => {
          const hay = `${p.title} ${p.content}`.toLowerCase();
          return { p, score: terms.filter((t) => hay.includes(t)).length };
        })
        .filter((r) => r.score > 0)
        .sort((a, b) => b.score - a.score || a.p.path.localeCompare(b.p.path))
        .slice(0, limit)
        .map(({ p }) => ({ path: p.path, title: p.title, version: 1, snippet: p.content.replace(/\s+/g, " ").slice(0, 160) }));
    },
    async read(path) {
      const page = byPath.get(path);
      if (!page) throw new PageNotFound(path);
      return { path, title: page.title, version: 1, updatedAt: "2026-12-14T09:00:00.000Z", lastEditor: editor, source: toSource(page) };
    },
  };
}
