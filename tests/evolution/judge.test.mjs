import { test } from "node:test";
import assert from "node:assert/strict";
import { anonymize, buildPrompt, parseVerdict } from "../../evolution/bin/judge.mjs";

test("anonymize maps labels to variants deterministically per seed", () => {
  const a = anonymize(["base", "cand"], "seed-1");
  const b = anonymize(["base", "cand"], "seed-1");
  assert.deepEqual(a, b);
  assert.deepEqual([...a.keys()].sort(), ["A", "B"]);
});

test("anonymize covers both variants exactly once", () => {
  const m = anonymize(["base", "cand"], "seed-7");
  assert.deepEqual([...m.values()].sort(), ["base", "cand"]);
});

test("buildPrompt hides which side is the candidate", () => {
  const p = buildPrompt({ taskMd: "fix the thing", a: "output A", b: "output B" });
  assert.match(p, /fix the thing/);
  assert.match(p, /output A/);
  assert.doesNotMatch(p, /candidate/i);
  assert.doesNotMatch(p, /\bbase\b/i);
});

test("parseVerdict reads the pick from a JSON object", () => {
  const v = parseVerdict('noise\n{"pick":"A","scores":{"A":4,"B":2},"reasons":"A completed the request"}');
  assert.equal(v.pick, "A");
  assert.match(v.reasons, /completed/);
});

test("parseVerdict treats unparsable output as a tie (no adoption)", () => {
  const v = parseVerdict("I think A is better");
  assert.equal(v.pick, "tie");
});

test("parseVerdict accepts a lowercase pick and rejects garbage picks", () => {
  assert.equal(parseVerdict('{"pick":"b"}').pick, "B");
  assert.equal(parseVerdict('{"pick":"maybe"}').pick, "tie");
});

test("parseVerdict unwraps the claude CLI result envelope", () => {
  const envelope = JSON.stringify({
    type: "result", is_error: false, result:
      '{"pick":"B","scores":{"A":1,"B":4},"reasons":"B finished the work"}',
    total_cost_usd: 0.01,
  });
  const v = parseVerdict(envelope);
  assert.equal(v.pick, "B");
  assert.match(v.reasons, /finished/);
});

test("parseVerdict unwraps an envelope with surrounding noise lines", () => {
  const out = '[claude-code:unrecognized_model] {"model":"Classifier"}\n' +
    JSON.stringify({ type: "result", result: '{"pick":"A","reasons":"A is complete"}' }) + "\n";
  assert.equal(parseVerdict(out).pick, "A");
});
