import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { runVerify } from "../../evolution/bin/verify-lib.mjs";
import { parseTaskYaml } from "../../evolution/bin/task-yaml.mjs";
import { REPO_ROOT } from "../helpers/run-hook.mjs";

function git(cwd, ...args) {
  return execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8" });
}

// Build a tiny repo: commit1 = broken file, commit2 = fixed file + checker.
function makeTaskRepo(t) {
  const repo = fs.mkdtempSync(path.join(os.tmpdir(), "vt-repo-"));
  t.after(() => fs.rmSync(repo, { recursive: true, force: true }));
  git(repo, "init", "-q");
  git(repo, "config", "user.email", "t@t");
  git(repo, "config", "user.name", "t");
  fs.writeFileSync(path.join(repo, "file.txt"), "broken\n");
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", "pre");
  fs.writeFileSync(path.join(repo, "file.txt"), "fixed\n");
  fs.mkdirSync(path.join(repo, "tests"));
  fs.writeFileSync(
    path.join(repo, "tests", "check.mjs"),
    'import fs from "node:fs";\n' +
      'const ok = fs.readFileSync("file.txt", "utf8").startsWith("fixed");\n' +
      "process.exit(ok ? 0 : 1);\n",
  );
  git(repo, "add", "-A");
  git(repo, "commit", "-q", "-m", "fix");
  const fix = git(repo, "rev-parse", "--short=7", "HEAD").trim();
  const preHash = git(repo, "rev-parse", "--short=7", "HEAD~1").trim();
  return { repo, preHash, fix };
}

test("runVerify fails before fix and passes after fix is applied", (t) => {
  const { repo, preHash, fix } = makeTaskRepo(t);
  const taskDir = fs.mkdtempSync(path.join(os.tmpdir(), "vt-task-"));
  t.after(() => fs.rmSync(taskDir, { recursive: true, force: true }));
  fs.writeFileSync(
    path.join(taskDir, "task.yaml"),
    `id: vt-001\ndomain: test\nrepo: ${repo.replace(/\\/g, "/")}\n` +
      `pre_commit: ${preHash}\nfix_commit: ${fix}\n` +
      `verify_cmd: node tests/check.mjs\ntimeout_s: 60\nmax_cost_usd: 1\n` +
      `verify_files:\n  - tests/check.mjs\n`,
  );
  const work = path.join(taskDir, "work");
  execFileSync("git", ["-C", repo, "worktree", "add", "--detach", work, preHash]);

  // Before the fix: checker absent (overlay adds it), file broken → fail.
  const before = runVerify(taskDir, work);
  assert.equal(before.pass, false);
  // The overlay must have placed the checker into the worktree.
  assert.ok(fs.existsSync(path.join(work, "tests", "check.mjs")), "checker overlaid");

  // Simulate the model's fix.
  fs.writeFileSync(path.join(work, "file.txt"), "fixed\n");
  const after = runVerify(taskDir, work);
  assert.equal(after.pass, true);
  assert.equal(typeof after.log, "string");
});

test("seed task dirs parse and contain required fields", () => {
  for (const id of ["sr-001-orphan-toolcalls", "sh-001-output-size", "qb-001-weight-pairing"]) {
    const dir = path.join(REPO_ROOT, "evolution", "tasks", id);
    const t = parseTaskYaml(fs.readFileSync(path.join(dir, "task.yaml"), "utf8"));
    for (const k of ["id", "domain", "repo", "pre_commit", "fix_commit", "verify_cmd", "verify_files"]) {
      assert.ok(t[k], `${id}: missing ${k}`);
    }
    assert.ok(Array.isArray(t.verify_files) && t.verify_files.length > 0, `${id}: verify_files non-empty`);
    assert.ok(fs.existsSync(path.join(dir, "task.md")), `${id}: missing task.md`);
    assert.ok(fs.existsSync(path.join(dir, "verify.mjs")), `${id}: missing verify.mjs`);
  }
});
