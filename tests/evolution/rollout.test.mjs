import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  parseArgs,
  parseClaudeResult,
  buildScore,
  appendLedger,
} from "../../evolution/bin/rollout.mjs";

test("parseArgs: defaults and overrides", () => {
  const a = parseArgs(["evolution/tasks/sr-001-orphan-toolcalls"]);
  assert.equal(a.taskDir, "evolution/tasks/sr-001-orphan-toolcalls");
  assert.equal(a.variant, "base");
  assert.equal(a.harness, null);
  assert.equal(a.clean, false);

  const b = parseArgs(["t", "--variant", "cand-1", "--harness", "D:/x", "--clean"]);
  assert.equal(b.variant, "cand-1");
  assert.equal(b.harness, "D:/x");
  assert.equal(b.clean, true);
});

test("parseClaudeResult: finds the JSON object after warning lines", () => {
  const stdout =
    '[claude-code:unrecognized_model] {"model":"Classifier"}\n' +
    '{"type":"result","is_error":false,"result":"done","total_cost_usd":0.21,' +
    '"num_turns":4,"duration_ms":8000,"session_id":"s1"}\n';
  const r = parseClaudeResult(stdout);
  assert.equal(r.is_error, false);
  assert.equal(r.total_cost_usd, 0.21);
  assert.equal(r.num_turns, 4);
});

test("parseClaudeResult: returns null when no JSON object present", () => {
  assert.equal(parseClaudeResult("total garbage\n"), null);
  assert.equal(parseClaudeResult(""), null);
});

test("buildScore: full result path", () => {
  const s = buildScore(
    { id: "sr-001", max_cost_usd: 5 },
    "base",
    "C:/h",
    { is_error: false, result: "ok", total_cost_usd: 1.2, num_turns: 9, duration_ms: 90000, session_id: "s" },
    { pass: true, log: "3 passed" },
    { timedOut: false },
  );
  assert.equal(s.task, "sr-001");
  assert.equal(s.verify_pass, true);
  assert.equal(s.cost_usd, 1.2);
  assert.equal(s.num_turns, 9);
  assert.equal(s.duration_s, 90);
  assert.equal(s.timeout, false);
  assert.equal(s.verify_stderr_tail, "3 passed");
  assert.ok(s.timestamp);
});

test("buildScore: timeout path skips verify, marks timeout", () => {
  const s = buildScore(
    { id: "x", max_cost_usd: 5 }, "base", "C:/h", null, null, { timedOut: true },
  );
  assert.equal(s.timeout, true);
  assert.equal(s.verify_pass, false);
  assert.equal(s.cost_usd, null);
});

test("buildScore: cost overrun skips verify", () => {
  const s = buildScore(
    { id: "x", max_cost_usd: 1 }, "base", "C:/h",
    { is_error: false, result: "ok", total_cost_usd: 9, num_turns: 40, duration_ms: 1000, session_id: "s" },
    null, { timedOut: false },
  );
  assert.equal(s.verify_pass, false);
  assert.equal(s.cost_exceeded, true);
});

test("appendLedger: appends one JSON line per call", () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ledger-"));
  const file = path.join(dir, "ledger.jsonl");
  appendLedger(file, { a: 1 });
  appendLedger(file, { a: 2 });
  const lines = fs.readFileSync(file, "utf8").trim().split("\n");
  assert.equal(lines.length, 2);
  assert.deepEqual(lines.map((l) => JSON.parse(l).a), [1, 2]);
});

test("buildScore timeout records a conservative cost upper bound", () => {
  const s = buildScore(
    { id: "x", max_cost_usd: 6 }, "base", "C:/h", null, null,
    { timedOut: true, usageAtTimeout: { assistantMessages: 30, outputTokens: 9000, inputTokens: 100000 } },
  );
  assert.equal(s.cost_usd, null);
  assert.equal(s.cost_upper_bound, 6);
  assert.equal(s.usage_at_timeout.outputTokens, 9000);
});

test("buildScore success path has no upper bound", () => {
  const s = buildScore(
    { id: "x", max_cost_usd: 6 }, "base", "C:/h",
    { is_error: false, result: "ok", total_cost_usd: 1, num_turns: 3, duration_ms: 1000, session_id: "s" },
    { pass: true, log: "" }, { timedOut: false },
  );
  assert.equal(s.cost_upper_bound, null);
});
