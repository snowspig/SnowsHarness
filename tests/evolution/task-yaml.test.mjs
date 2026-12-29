import { test } from "node:test";
import assert from "node:assert/strict";
import { parseTaskYaml } from "../../evolution/bin/task-yaml.mjs";

const SAMPLE = `# task metadata
id: sr-001
domain: snowsrouter
repo: D:/Quant/SnowsHarness/references/SnowsRouter
pre_commit: 4cb5425^
fix_commit: 4cb5425
verify_cmd: C:/Users/Tao/miniconda3/python.exe -m pytest tests/test_completions.py -q
timeout_s: 600
max_cost_usd: 5.0
verify_files:
  - tests/test_completions.py
`;

test("parses flat keys, numbers, and one-level lists", () => {
  const t = parseTaskYaml(SAMPLE);
  assert.equal(t.id, "sr-001");
  assert.equal(t.domain, "snowsrouter");
  assert.equal(t.pre_commit, "4cb5425^");
  assert.equal(t.timeout_s, 600);
  assert.equal(t.max_cost_usd, 5.0);
  assert.deepEqual(t.verify_files, ["tests/test_completions.py"]);
});

test("handles CRLF line endings and multiple list items", () => {
  const t = parseTaskYaml("a: 1\r\nlist:\r\n  - x\r\n  - y\r\n");
  assert.equal(t.a, 1);
  assert.deepEqual(t.list, ["x", "y"]);
});

test("skips comments and blank lines", () => {
  const t = parseTaskYaml("# c\n\nk: v\n");
  assert.deepEqual(t, { k: "v" });
});

test("inline comments are stripped from values", () => {
  const t = parseTaskYaml("timeout_s: 900  # why not\ncmd: pytest -q  # trailing\nkeep: a#b\n");
  assert.equal(t.timeout_s, 900);
  assert.equal(t.cmd, "pytest -q");
  assert.equal(t.keep, "a#b");
});

test("numeric gate fields fail loudly when malformed (loadTask)", async () => {
  const { loadTask } = await import("../../evolution/bin/verify-lib.mjs");
  const { mkdtempSync, writeFileSync } = await import("node:fs");
  const { tmpdir } = await import("node:os");
  const { join } = await import("node:path");
  const dir = mkdtempSync(join(tmpdir(), "task-bad-"));
  writeFileSync(join(dir, "task.yaml"), "id: bad\ntimeout_s: 900s\nmax_cost_usd: 5\n");
  assert.throws(() => loadTask(dir), /timeout_s must be a positive number/);
});

test("parseTaskYaml keeps all-digit commit hashes as strings", () => {
  // A short hash such as 0123456 would otherwise lose its leading zero.
  const t = parseTaskYaml("pre_commit: 0012345\nfix_commit: 1234567\ntimeout_s: 60\n");
  assert.equal(t.pre_commit, "0012345");
  assert.equal(t.fix_commit, "1234567");
  assert.equal(t.timeout_s, 60);
});
