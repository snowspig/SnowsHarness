import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { installHooks } from "../../scripts/install-githooks.mjs";
import { lastSettle, reportPath, resolveBase, settleCheck } from "../../scripts/settle-check.mjs";
import { addHookFiles, env, fakeKey, makeRepo, passing } from "../helpers/git-repo.mjs";

test("settleCheck scans branch commits and records the result", async (t) => {
  const { root, git, write, commit } = makeRepo(t);
  addHookFiles(write);
  commit("hooks");
  installHooks(root);
  const ok = await settleCheck({ root, registry: passing });
  assert.equal(ok.ok, true);
  assert.equal(ok.commits, 0);

  git("checkout", "-q", "-b", "feature/x");
  write("f.txt", `${fakeKey()}\n`);
  git("add", "f.txt");
  git("commit", "-q", "--no-verify", "-m", "bypass");
  write("g.txt", "pending\n");
  const bad = await settleCheck({ root, registry: passing });
  assert.equal(bad.ok, false);
  assert.equal(bad.commits, 1);
  assert.equal(bad.uncommitted, 1);
  assert.equal(lastSettle(root).head, bad.head);
  assert.ok(!JSON.stringify(lastSettle(root)).includes(fakeKey()));
});

test("settleCheck fails when the git hooks were switched off", async (t) => {
  const { root, write } = makeRepo(t);
  addHookFiles(write);
  const e = await settleCheck({ root, registry: passing, report: false });
  assert.equal(e.ok, false);
  assert.equal(e.results.find((r) => r.name === "githooks").ok, false);
  assert.equal(lastSettle(root), null);
});

test("resolveBase prefers the remote default branch over a stale local main", (t) => {
  const { root, git, commit, head } = makeRepo(t);
  const bare = path.join(root, "_remotes", "origin.git");
  fs.mkdirSync(path.dirname(bare), { recursive: true });
  execFileSync("git", ["init", "-q", "--bare", "-b", "main", bare], { env });
  git("remote", "add", "origin", bare);
  const pushed = head();
  git("push", "-q", "origin", "main");
  git("fetch", "-q", "origin");
  git("symbolic-ref", "refs/remotes/origin/HEAD", "refs/remotes/origin/main");
  commit("local work");
  const base = resolveBase(root);
  assert.equal(base.ref, "origin/main");
  assert.equal(base.sha, pushed);
});

test("lastSettle skips a torn trailing line", (t) => {
  const { root } = makeRepo(t);
  const file = reportPath(root);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify({ ok: true, marker: 1 })}\n{"torn":`);
  assert.equal(lastSettle(root).marker, 1);
});
