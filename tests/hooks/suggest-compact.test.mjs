import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { runHook, sessionId } from "../helpers/run-hook.mjs";

const call = (sid) => ({ session_id: sid, tool_name: "Bash", tool_input: { command: "ls" } });
const counterFile = (sid) => path.join(os.tmpdir(), `claude-tool-counter-${sid}.json`);

test("counts per session and suggests at threshold", () => {
  const sid = sessionId();
  const env = { SNOWS_COMPACT_THRESHOLD: "3" };
  assert.equal(runHook("hooks/suggest-compact.js", call(sid), { env }).stderr, "");
  assert.equal(runHook("hooks/suggest-compact.js", call(sid), { env }).stderr, "");
  const third = runHook("hooks/suggest-compact.js", call(sid), { env });
  assert.match(third.stderr, /\[COMPACT SUGGESTION\]/);
  // suggested flag: 4th call is silent
  assert.equal(runHook("hooks/suggest-compact.js", call(sid), { env }).stderr, "");
  fs.rmSync(counterFile(sid), { force: true });
});

test("separate sessions do not share counters", () => {
  const a = sessionId(), b = sessionId();
  const env = { SNOWS_COMPACT_THRESHOLD: "2" };
  runHook("hooks/suggest-compact.js", call(a), { env });
  runHook("hooks/suggest-compact.js", call(b), { env });
  const secondB = runHook("hooks/suggest-compact.js", call(b), { env });
  assert.match(secondB.stderr, /\[COMPACT SUGGESTION\]/); // b reached 2 despite a
  fs.rmSync(counterFile(a), { force: true });
  fs.rmSync(counterFile(b), { force: true });
});

test("malformed stdin exits 0 silently", () => {
  const r = runHook("hooks/suggest-compact.js", "{not json");
  assert.equal(r.exitCode, 0);
});
