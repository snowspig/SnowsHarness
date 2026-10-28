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
