import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { checkBudgets } from "../../scripts/verify-doc-budgets.mjs";

function rulesDir(t, files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "budgets-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const [rel, content] of Object.entries(files)) {
    const p = path.join(dir, rel);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, content);
  }
  return dir;
}

test("a file within budget passes", (t) => {
  const dir = rulesDir(t, { "common/a.md": "x".repeat(100) });
  const r = checkBudgets(dir, { "common/a.md": 200 }, 1000);
  assert.deepEqual(r.failures, []);
  assert.equal(r.total, 100);
});

test("an oversized file fails", (t) => {
  const dir = rulesDir(t, { "common/a.md": "x".repeat(300) });
  const r = checkBudgets(dir, { "common/a.md": 200 }, 1000);
  assert.equal(r.failures.length, 1);
  assert.equal(r.failures[0].reason, "over budget");
});

test("a missing file fails", (t) => {
  const dir = rulesDir(t, {});
  const r = checkBudgets(dir, { "common/a.md": 200 }, 1000);
  assert.equal(r.failures.length, 1);
  assert.equal(r.failures[0].reason, "missing");
});

test("total budget overrun fails even when each file fits", (t) => {
  const dir = rulesDir(t, { "common/a.md": "x".repeat(150), "common/b.md": "y".repeat(150) });
  const r = checkBudgets(dir, { "common/a.md": 200, "common/b.md": 200 }, 200);
  assert.equal(r.failures.length, 1);
  assert.equal(r.failures[0].file, "TOTAL");
});
