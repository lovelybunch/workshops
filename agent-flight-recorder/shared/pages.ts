// Small write helpers. Coconut keeps every revision, so a re-run that writes
// the same text would only add noise to the history. These skip no-op writes.

import { CocoNotFoundError, type CocoClient } from "coconut-sdk";

export async function upsertIfChanged(
  client: CocoClient,
  path: string,
  page: { title: string; content: string; frontmatter?: Record<string, unknown>; note: string },
): Promise<{ version: number; changed: boolean }> {
  try {
    const current = await client.pages.get(path);
    const sameFrontmatter = JSON.stringify(current.frontmatter) === JSON.stringify(page.frontmatter ?? {});
    if (current.content.trim() === page.content.trim() && current.title === page.title && sameFrontmatter) {
      return { version: current.version, changed: false };
    }
  } catch (err) {
    if (!(err instanceof CocoNotFoundError)) throw err;
  }
  const written = await client.pages.upsert(path, page);
  return { version: written.version, changed: true };
}

export async function exists(client: CocoClient, path: string): Promise<boolean> {
  try {
    await client.pages.get(path);
    return true;
  } catch (err) {
    if (err instanceof CocoNotFoundError) return false;
    throw err;
  }
}
