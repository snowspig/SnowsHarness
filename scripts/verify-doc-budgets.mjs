#!/usr/bin/env node
// Enforces per-file and total char budgets on rules/ — rules load in EVERY
// session, so bloat is a permanent tax. Over budget = exit 1.
// Add a file? Add a budget line here. Over budget? Cut, don't raise the cap.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const BUDGETS = {
  "rules/common/memory-palace.md": 1200,
  "rules/python/patterns.md": 2000,
  "rules/frontend/patterns.md": 1800,
  "rules/common/coding-style.md": 2400,
  "rules/common/testing.md": 1700,
  "rules/common/git-workflow.md": 1300,
  "rules/common/collaboration.md": 1300,
  "rules/code-indexing.md": 1200,
  "rules/common/code-review.md": 600,
  "rules/common/file-organization.md": 550,
  "rules/harness-quality.md": 400,
};
const TOTAL_BUDGET = 14000;

let total = 0;
let failures = 0;
for (const [rel, max] of Object.entries(BUDGETS)) {
  const p = path.join(REPO, rel);
  if (!fs.existsSync(p)) {
    console.error(`  FAIL missing: ${rel}`);
    failures++;
    continue;
  }
  const size = fs.readFileSync(p, "utf8").length;
  total += size;
  const mark = size > max ? "FAIL" : "ok  ";
  console.log(`  ${mark} ${String(size).padStart(6)} / ${max}  ${rel}`);
  if (size > max) failures++;
}
console.log(
  `  ${total <= TOTAL_BUDGET ? "ok  " : "FAIL"} ${String(total).padStart(6)} / ${TOTAL_BUDGET}  TOTAL`,
);
process.exit(failures > 0 || total > TOTAL_BUDGET ? 1 : 0);
