import { test } from "node:test";
import assert from "node:assert/strict";
import { runHook } from "./helpers/run-hook.mjs";

test("secret-detect passes on benign input (smoke)", () => {
  const r = runHook("hooks/secret-detect.js", {
    tool_name: "Write",
    tool_input: { file_path: "x.js", content: "const a = 1;" },
  });
  assert.equal(r.exitCode, 0);
});
