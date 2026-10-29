import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { hashHarness, makeKey, readCache, writeCache } from "../../evolution/bin/cache.mjs";

function makeRepo(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cache-repo-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.mkdirSync(path.join(dir, "rules"), { recursive: true });
  fs.writeFileSync(path.join(dir, "rules", "a.md"), "rule a");
  fs.writeFileSync(path.join(dir, "settings.template.json"), "{}");
  return dir;
}

test("hashHarness changes when a rule changes, stable otherwise", (t) => {
  const repo = makeRepo(t);
  const h1 = hashHarness(repo);
  const h2 = hashHarness(repo);
  assert.equal(h1, h2);
  fs.writeFileSync(path.join(repo, "rules", "a.md"), "rule a changed");
  assert.notEqual(hashHarness(repo), h1);
});

test("makeKey includes harness hash and task identity", (t) => {
  const repo = makeRepo(t);
  const h = hashHarness(repo);
  const k1 = makeKey(h, { id: "sh-001", fix_commit: "abc", verify_cmd: "npm test" });
  const k2 = makeKey(h, { id: "sh-001", fix_commit: "abc", verify_cmd: "npm test" });
  const k3 = makeKey(h, { id: "qb-001", fix_commit: "abc", verify_cmd: "npm test" });
  assert.equal(k1, k2);
  assert.notEqual(k1, k3);
});

test("readCache returns undefined for a miss and the score for a hit", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cache-file-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "cache.json");
  assert.equal(readCache(file, "nope"), undefined);
  writeCache(file, "k", { verify_pass: true, cost_usd: 1 });
  assert.deepEqual(readCache(file, "k"), { verify_pass: true, cost_usd: 1 });
  assert.equal(readCache(file, "other"), undefined);
});

test("readCache survives a corrupt file", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "cache-bad-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, "cache.json");
  fs.writeFileSync(file, "{not json");
  assert.equal(readCache(file, "k"), undefined);
});
