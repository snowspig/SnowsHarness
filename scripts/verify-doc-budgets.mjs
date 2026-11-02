#!/usr/bin/env node
// Enforces per-file and total char budgets on rules/ — rules load in EVERY
// session, so bloat is a permanent tax. Over budget = exit 1.
// Add a file? Add a budget line here. Over budget? Cut, don't raise the cap.
//
//   node scripts/verify-doc-budgets.mjs [--rules-dir <dir>]
// --rules-dir checks a candidate harness copy instead of the repo's rules/.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const BUDGETS = {
  "common/memory-palace.md": 1200,
  "python/patterns.md": 2000,
  "frontend/patterns.md": 1800,
  "common/coding-style.md": 2400,
  "common/testing.md": 1700,
  "common/git-workflow.md": 1300,
  "common/collaboration.md": 1300,
  "code-indexing.md": 1200,
  "common/code-review.md": 600,
  "common/file-organization.md": 550,
  "harness-quality.md": 400,
};
const TOTAL_BUDGET = 14000;

export function checkBudgets(rulesDir, budgets = BUDGETS, totalBudget = TOTAL_BUDGET) {
  let total = 0;
  const failures = [];
  for (const [rel, max] of Object.entries(budgets)) {
    const p = path.resolve(rulesDir, rel);
    if (!fs.existsSync(p)) {
      failures.push({ file: rel, reason: "missing" });
      continue;
    }
    const size = fs.readFileSync(p, "utf8").length;
    total += size;
    if (size > max) failures.push({ file: rel, size, max, reason: "over budget" });
  }
  if (total > totalBudget) failures.push({ file: "TOTAL", size: total, max: totalBudget, reason: "over budget" });
  return { total, failures };
}

function main() {
  const argv = process.argv.slice(2);
  const idx = argv.indexOf("--rules-dir");
  const rulesDir = idx >= 0 ? argv[idx + 1] : path.join(REPO, "rules");

  const { total, failures } = checkBudgets(rulesDir);
  for (const [rel, max] of Object.entries(BUDGETS)) {
    const p = path.resolve(rulesDir, rel);
    const size = fs.existsSync(p) ? fs.readFileSync(p, "utf8").length : null;
    const mark = size === null ? "FAIL" : size > max ? "FAIL" : "ok  ";
    console.log(`  ${mark} ${size === null ? "   n/a" : String(size).padStart(6)} / ${max}  ${rel}`);
  }
  console.log(
    `  ${total <= TOTAL_BUDGET ? "ok  " : "FAIL"} ${String(total).padStart(6)} / ${TOTAL_BUDGET}  TOTAL`,
  );
  if (failures.length) {
    for (const f of failures) console.error(`  FAIL ${f.file}: ${f.reason}`);
    process.exit(1);
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) main();
