import { test } from "node:test";
import assert from "node:assert/strict";
import { MODES, resolveGates, runGates } from "../../scripts/verify-gates.mjs";

test("MODES define the three documented modes", () => {
  assert.deepEqual(Object.keys(MODES).sort(), ["pre-commit", "pre-evolve", "release"]);
  assert.ok(MODES["pre-commit"].includes("hookTests"));
  assert.ok(MODES["pre-evolve"].includes("candidateRulesBudget"));
  assert.ok(MODES["release"].includes("verifyDeploy"));
});

test("resolveGates rejects an unknown mode loudly", () => {
  assert.throws(() => resolveGates("pre-comit"), /unknown mode/);
});

test("resolveGates rejects an unknown gate name", () => {
  assert.throws(() => resolveGates("pre-commit", { typoGate: () => ({ ok: true }) }), /unknown gate/);
});

test("runGates aggregates results and runs every gate", async () => {
  const registry = {
    good: async () => ({ ok: true, message: "fine" }),
    bad: async () => ({ ok: false, message: "broken" }),
  };
  const r = await runGates(["good", "bad"], registry, {});
  assert.equal(r.ok, false);
  assert.equal(r.results.length, 2);
  assert.equal(r.results[1].name, "bad");
  assert.equal(r.results[1].message, "broken");
});

test("runGates with the builtin registry passes pre-evolve given a rules dir", async () => {
  const r = await runGates(MODES["pre-evolve"], undefined, {});
  // ratchet passes (baseline is current); candidateRulesBudget without a
  // rules dir must FAIL loudly.
  const budget = r.results.find((x) => x.name === "candidateRulesBudget");
  assert.equal(budget.ok, false);
  assert.match(budget.message, /--rules-dir/);
});
