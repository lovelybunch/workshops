// The regression suite lives in Coconut as one JSON page, so it is versioned,
// reviewable, and readable by anyone with access to the space.

import { CocoNotFoundError, type CocoClient } from "coconut-sdk";
import type { Suite } from "./cases.js";

export const SUITE_PATH = "evals/regression-suite.json";

export async function loadSuite(client: CocoClient, space: string): Promise<Suite> {
  try {
    const page = await client.pages.get(`${space}/${SUITE_PATH}`);
    return JSON.parse(page.content) as Suite;
  } catch (err) {
    if (err instanceof CocoNotFoundError) {
      return { description: "Regression cases drafted from overridden and failed concierge runs.", cases: [] };
    }
    throw err;
  }
}

export async function saveSuite(client: CocoClient, space: string, suite: Suite, note: string): Promise<number> {
  const written = await client.pages.upsert(`${space}/${SUITE_PATH}`, { content: `${JSON.stringify(suite, null, 2)}\n`, note });
  return written.version;
}
