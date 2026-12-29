import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { hooksStatus, installHooks, uninstallHooks } from "../../scripts/install-githooks.mjs";
import { prePush, pushRanges } from "../../scripts/git-hook.mjs";
import { REPO_ROOT } from "../helpers/run-hook.mjs";
import { addHookFiles, env, fakeKey, makeRepo, passing } from "../helpers/git-repo.mjs";

// prePush prints the gate table; keep the test output readable.
async function quietPrePush(stdin, opts) {
  const log = console.log;
  console.log = () => {};
  try {
    return await prePush(stdin, opts);
  } finally {
    console.log = log;
  }
}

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

test("a forced install is reversible and says what it replaced", (t) => {
  const { root, git, write } = makeRepo(t);
  addHookFiles(write);
  git("config", "core.hooksPath", ".husky");
  assert.match(installHooks(root, { force: true }), /previous value "\.husky" saved/);
  assert.ok(hooksStatus(root).installed);
  assert.match(uninstallHooks(root), /restored previous core\.hooksPath=\.husky/);
  assert.equal(git("config", "--get", "core.hooksPath"), ".husky");

  // "./githooks" and the absolute path point at the same directory.
  for (const spelling of ["./githooks", path.join(root, "githooks")]) {
    git("config", "core.hooksPath", spelling);
    assert.ok(hooksStatus(root).installed, spelling);
    assert.equal(installHooks(root), "up to date");
  }
});

test("a forced install reports the legacy hooks it bypasses", (t) => {
  const { root, write } = makeRepo(t);
  addHookFiles(write);
  const legacyDir = path.join(root, ".git", "hooks");
  fs.mkdirSync(legacyDir, { recursive: true });
  fs.writeFileSync(path.join(legacyDir, "pre-commit"), "#!/bin/sh\n");
  assert.match(installHooks(root, { force: true }), /bypassed legacy hooks: pre-commit/);
  // Nothing was replaced, so uninstalling leaves no saved value behind.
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
  assert.deepEqual(pushRanges(`(delete) ${zero} refs/heads/x ${base}`, "origin"), []);
  assert.throws(() => pushRanges(`refs/heads/main ${head()} refs/heads/main ${zero}`), /remote/);
  assert.deepEqual(
    pushRanges(`refs/heads/main ${head()} refs/heads/main ${zero}`, "origin")[0].args,
    [head(), "--not", "--remotes=origin"],
  );
  const stdin = `refs/heads/main ${head()} refs/heads/main ${base}\n`;
  assert.equal(await quietPrePush(stdin, { root, registry: passing, remote: "origin" }), true);
  write("d.txt", `${fakeKey()}\n`);
  commit("sneaked");
  assert.equal(await quietPrePush(`refs/heads/main ${head()} refs/heads/main ${base}\n`, { root, registry: passing, remote: "origin" }), false);
});

test("prePush scans commits even when another remote already has them", async (t) => {
  const { root, git, write, commit, head } = makeRepo(t);
  const remotes = path.join(root, "_remotes");
  fs.mkdirSync(remotes);
  const originBare = path.join(remotes, "origin.git");
  const otherBare = path.join(remotes, "other.git");
  for (const dir of [originBare, otherBare]) {
    execFileSync("git", ["init", "-q", "--bare", "-b", "main", dir], { env });
  }
  git("remote", "add", "origin", originBare);
  git("remote", "add", "other", otherBare);
  write("s.txt", `${fakeKey()}\n`);
  commit("secret");
  git("push", "-q", "other", "main");
  git("fetch", "-q", "other");
  git("checkout", "-q", "-b", "feature");
  git("commit", "-q", "--allow-empty", "-m", "work");
  const zero = "0".repeat(40);
  const opts = { root, registry: passing, remote: "origin" };
  const stdin = `refs/heads/feature ${head()} refs/heads/feature ${zero}\n`;
  // The secret commit is already on "other", but the push targets "origin",
  // so it is still about to be published and must be scanned.
  assert.equal(await quietPrePush(stdin, opts), false);
  git("push", "-q", "origin", "feature");
  git("fetch", "-q", "origin");
  assert.equal(await quietPrePush(stdin, opts), true);
});
