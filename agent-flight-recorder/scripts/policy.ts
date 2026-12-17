// Switches the concierge's prompt by writing a version to the policy page.
//
//   npm run policy -- v2      # the fix from exercise 04
//   npm run policy -- v1      # back to launch rules (to run the workshop again)
//
// Writes only when the text changes. Each write is a new page version, and
// every run record says which version it ran under.

import { coco, SPACE } from "../shared/env.js";
import { applyPolicy, POLICY_PATH, POLICY_VERSIONS, type PromptVersion } from "../shared/policy.js";

const wanted = process.argv.slice(2).find((a) => a in POLICY_VERSIONS) as PromptVersion | undefined;
if (!wanted) {
  console.error(`Usage: npm run policy -- ${Object.keys(POLICY_VERSIONS).join("|")}`);
  process.exit(2);
}
const { version, changed } = await applyPolicy(coco(), SPACE, wanted);
console.log(
  changed
    ? `${SPACE}/${POLICY_PATH} is now version ${version} (prompt ${wanted}).`
    : `${SPACE}/${POLICY_PATH} already has prompt ${wanted} (version ${version}). Nothing written.`,
);
