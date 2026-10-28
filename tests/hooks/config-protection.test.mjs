import { test } from "node:test";
import assert from "node:assert/strict";
import { runHook } from "../helpers/run-hook.mjs";

const edit = (file_path, new_string = "x") => runHook("hooks/config-protection.js", {
  tool_name: "Edit", tool_input: { file_path, old_string: "old", new_string },
});

test("warns (exit 0) on normal config edits", () => {
  const r = edit("pyproject.toml", 'dependencies = ["ruff"]');
  assert.equal(r.exitCode, 0);
  assert.match(r.stderr, /CONFIG PROTECTION/i);
});

test("blocks pure deletions of config content", () => {
  const r = edit("pyproject.toml", "");
  assert.equal(r.exitCode, 2);
  assert.match(r.stderr, /BLOCKED/i);
});

test("non-config files pass silently", () => {
  const r = edit("src/main.py", "x = 1");
  assert.equal(r.exitCode, 0);
  assert.equal(r.stderr, "");
});
