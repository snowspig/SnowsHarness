import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { computeDiff, applyToRepo } from "../../evolution/bin/adopt.mjs";

function mkTree(t, files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "adopt-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const [rel, content] of Object.entries(files)) {
    const p = path.join(dir, rel);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, content);
  }
  return dir;
}

test("computeDiff lists only changed text components", (t) => {
  const repo = mkTree(t, {
    "rules/a.md": "old\n",
    "rules/b.md": "same\n",
    "hooks/x.js": "hook\n",
  });
  const cand = mkTree(t, {
    "rules/a.md": "new\n",
    "rules/b.md": "same\n",
    "hooks/x.js": "changed hook\n",
  });
  const diff = computeDiff(repo, cand);
  assert.deepEqual(diff.map((d) => d.rel), ["rules/a.md"]); // hooks excluded
  assert.equal(diff[0].to, "new\n");
});

test("computeDiff reports deletions of files the candidate removed", (t) => {
  const repo = mkTree(t, { "rules/a.md": "old\n", "rules/b.md": "gone\n" });
  const cand = mkTree(t, { "rules/a.md": "old\n" });
  const diff = computeDiff(repo, cand);
  assert.deepEqual(diff.map((d) => d.rel), ["rules/b.md"]);
  assert.equal(diff[0].to, null);
});

test("applyToRepo copies the changed files and reports them", (t) => {
  const repo = mkTree(t, { "rules/a.md": "old\n" });
  const cand = mkTree(t, { "rules/a.md": "new\n" });
  const diff = computeDiff(repo, cand);
  const applied = applyToRepo(repo, diff);
  assert.deepEqual(applied, ["rules/a.md"]);
  assert.equal(fs.readFileSync(path.join(repo, "rules/a.md"), "utf8"), "new\n");
});
