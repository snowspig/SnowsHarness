import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { computeDiff, applyToRepo, landOnBranch } from "../../evolution/bin/adopt.mjs";
import { execFileSync } from "node:child_process";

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

test("landOnBranch commits only the diff and leaves unrelated untracked files alone", (t) => {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), "adopt-git-"));
  t.after(() => fs.rmSync(repo, { recursive: true, force: true }));
  const git = (...args) => execFileSync("git", ["-C", repo, ...args], { encoding: "utf8" });
  git("init", "-q");
  git("config", "user.email", "t@t");
  git("config", "user.name", "t");
  fs.writeFileSync(path.join(repo, "rules_a.md"), "old\n");
  git("add", "-A");
  git("commit", "-q", "-m", "init");
  // An unrelated untracked file that must NOT be swept into the branch.
  fs.writeFileSync(path.join(repo, "user-note.txt"), "precious draft\n");

  const diffs = [{ rel: "rules_a.md", from: "old\n", to: "new\n" }];
  landOnBranch(repo, "evolution-test", diffs, "test: apply diff");

  assert.equal(git("rev-parse", "--abbrev-ref", "HEAD").trim(), "master");
  const norm = (s) => s.replace(/\r\n/g, "\n");
  assert.equal(norm(fs.readFileSync(path.join(repo, "rules_a.md"), "utf8")), "old\n");
  assert.equal(norm(fs.readFileSync(path.join(repo, "user-note.txt"), "utf8")), "precious draft\n",
    "untracked file must survive the branch round-trip");
  const branchFiles = git("ls-tree", "-r", "--name-only", "evolution-test").trim().split("\n");
  assert.deepEqual(branchFiles, ["rules_a.md"], "branch contains only the diff");
});
