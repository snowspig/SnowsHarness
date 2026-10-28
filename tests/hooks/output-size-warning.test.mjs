import { test } from "node:test";
import assert from "node:assert/strict";
import { runHook } from "../helpers/run-hook.mjs";

const tool = (response) => ({
  tool_name: "Read",
  tool_input: { file_path: "big.log" },
  tool_response: response,
});

test("warns when string response exceeds threshold", () => {
  const r = runHook("hooks/output-size-warning.js", tool("x".repeat(11000)));
  assert.equal(r.exitCode, 0);
  assert.match(r.stderr, /output-size-warning/i);
});

test("warns on content-block response (Claude Code shape)", () => {
  const r = runHook("hooks/output-size-warning.js",
    tool({ content: [{ type: "text", text: "y".repeat(11000) }] }));
  assert.match(r.stderr, /output-size-warning/i);
});

test("silent for small outputs", () => {
  const r = runHook("hooks/output-size-warning.js", tool("small"));
  assert.equal(r.stderr, "");
});

test("silent when tool_response missing", () => {
  const r = runHook("hooks/output-size-warning.js", {
    tool_name: "Read", tool_input: { file_path: "x" },
  });
  assert.equal(r.exitCode, 0);
  assert.equal(r.stderr, "");
});
