import { test } from "node:test";
import assert from "node:assert/strict";
import { installHooks } from "../../scripts/install-githooks.mjs";
import { lastSettle, settleCheck } from "../../scripts/settle-check.mjs";
import { addHookFiles, fakeKey, makeRepo, passing } from "../helpers/git-repo.mjs";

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
