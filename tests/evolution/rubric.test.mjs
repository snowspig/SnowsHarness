import { test } from "node:test";
import assert from "node:assert/strict";
import { loadRubric, buildRubricPayload } from "../../evolution/bin/export-rubric.mjs";
import { buildPrompt } from "../../evolution/bin/judge.mjs";

test("loadRubric returns the repository rubric text", () => {
  const r = loadRubric();
  assert.match(r, /Blocker/);
  assert.match(r, /Nitpick/);
});

test("judge prompt includes the rubric file content", () => {
  const p = buildPrompt({ taskMd: "t", a: "A", b: "B" });
  assert.match(p, /Blocker/);
  assert.match(p, /Nitpick/);
});

test("rubric payload is valid JSON with the judgment_rubric key", () => {
  const payload = buildRubricPayload();
  const parsed = JSON.parse(payload);
  assert.ok(parsed.judgment_rubric.length > 50);
  assert.match(parsed.judgment_rubric, /Blocker/);
});
