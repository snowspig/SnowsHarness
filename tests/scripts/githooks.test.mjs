import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { hooksStatus, installHooks, uninstallHooks } from "../../scripts/install-githooks.mjs";
import { prePush, pushRanges } from "../../scripts/git-hook.mjs";
import { REPO_ROOT } from "../helpers/run-hook.mjs";
import { addHookFiles, env, fakeKey, makeRepo, passing } from "../helpers/git-repo.mjs";

test("installHooks is idempotent, refuses foreign hooks and uninstalls", (t) => {
  const { root, git, write } = makeRepo(t);
  addHookFiles(write);
  git("config", "core.hooksPath", "other");
  assert.throws(() => installHooks(root), /already other/);
  git("config", "--unset", "core.hooksPath");
  assert.match(installHooks(root), /installed/);
  assert.equal(installHooks(root), "up to date");
  assert.ok(hooksStatus(root).installed);
  assert.equal(uninstallHooks(root), "uninstalled");
  assert.equal(hooksStatus(root).installed, false);
});

test("the pre-commit wrapper blocks a commit when the shared gate fails", (t) => {
  const { root, git, write } = makeRepo(t);
  addHookFiles(write);
  write("scripts/git-hook.mjs", "console.error('gate:' + process.argv[2]); process.exit(1);\n");
  installHooks(root);
  git("add", "-A");
  const r = spawnSync("git", ["-C", root, "commit", "-q", "-m", "blocked"], { encoding: "utf8", env });
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /gate:pre-commit/);
  assert.equal(git("rev-list", "--count", "HEAD"), "1");
});

test("checked-in hook scripts use LF line endings", () => {
  for (const h of ["pre-commit", "pre-push"]) {
    assert.ok(!fs.readFileSync(path.join(REPO_ROOT, "githooks", h), "utf8").includes("\r"), h);
  }
});

test("prePush blocks a secret committed around pre-commit", async (t) => {
  const { root, write, commit, head } = makeRepo(t);
  const base = head();
  write("e.txt", "fine\n");
  commit("clean");
  const zero = "0".repeat(40);
  assert.deepEqual(pushRanges(`(delete) ${zero} refs/heads/x ${base}`), []);
  assert.deepEqual(pushRanges(`refs/heads/main ${head()} refs/heads/main ${zero}`)[0].args, [head(), "--not", "--remotes"]);
  const push = () => prePush(`refs/heads/main ${head()} refs/heads/main ${base}\n`, { root, registry: passing });
  const log = console.log;
  console.log = () => {};
  try {
    assert.equal(await push(), true);
    write("d.txt", `${fakeKey()}\n`);
    commit("sneaked");
    assert.equal(await push(), false);
  } finally {
    console.log = log;
  }
});
