import { test } from "node:test";
import assert from "node:assert/strict";
import { selectTasks, decideAdoption, summarizeCost } from "../../evolution/bin/evolve.mjs";

const BASE = {
  "sh-001": { verify_pass: false, cost_usd: 1.5 },
  "qb-001": { verify_pass: true, cost_usd: 3.5 },
};

test("selectTasks defaults to the light task set and can extend it", () => {
  const ids = ["sh-001", "qb-001", "sr-001"].map((id) => ({ id }));
  const def = selectTasks(ids, []);
  assert.deepEqual(def.map((t) => t.id).sort(), ["qb-001", "sh-001"]);
  const ext = selectTasks(ids, ["sr-001"]);
  assert.deepEqual(ext.map((t) => t.id).sort(), ["qb-001", "sh-001", "sr-001"]);
});

test("selectTasks ignores unknown task ids", () => {
  const ids = [{ id: "sh-001" }];
  assert.deepEqual(selectTasks(ids, ["nope"]).map((t) => t.id), ["sh-001"]);
});

test("decideAdoption rejects when a task regresses", () => {
  const d = decideAdoption(
    { "sh-001": { verify_pass: true }, "qb-001": { verify_pass: true } },
    { "sh-001": { verify_pass: true }, "qb-001": { verify_pass: false } },
    { "sh-001": "cand", "qb-001": "cand" },
    { generalizationOk: true, gateOk: true },
  );
  assert.equal(d.adopted, false);
  assert.match(d.reason, /regress/i);
});

test("decideAdoption rejects when a judge actively prefers base", () => {
  const d = decideAdoption(
    { "sh-001": { verify_pass: false }, "qb-001": { verify_pass: true } },
    { "sh-001": { verify_pass: true }, "qb-001": { verify_pass: true } },
    { "sh-001": "cand", "qb-001": "base" },
    { generalizationOk: true, gateOk: true },
  );
  assert.equal(d.adopted, false);
  assert.match(d.reason, /judge/i);
});

test("decideAdoption treats a judge tie as quality-neutral (does not veto)", () => {
  const d = decideAdoption(
    { "sh-001": { verify_pass: false }, "qb-001": { verify_pass: true } },
    { "sh-001": { verify_pass: true }, "qb-001": { verify_pass: true } },
    { "sh-001": "tie", "qb-001": "tie" },
    { generalizationOk: true, gateOk: true },
  );
  assert.equal(d.adopted, true);
});

test("decideAdoption accepts a strict Pareto win with all judges on candidate", () => {
  const d = decideAdoption(
    { "sh-001": { verify_pass: false }, "qb-001": { verify_pass: true } },
    { "sh-001": { verify_pass: true }, "qb-001": { verify_pass: true } },
    { "sh-001": "cand", "qb-001": "cand" },
    { generalizationOk: true, gateOk: true },
  );
  assert.equal(d.adopted, true);
});

test("decideAdoption rejects when generalization or gates failed", () => {
  const base = { "sh-001": { verify_pass: false } };
  const cand = { "sh-001": { verify_pass: true } };
  const judges = { "sh-001": "cand" };
  assert.equal(decideAdoption(base, cand, judges, { generalizationOk: false, gateOk: true }).adopted, false);
  assert.equal(decideAdoption(base, cand, judges, { generalizationOk: true, gateOk: false }).adopted, false);
});

test("summarizeCost sums the iteration's ledger delta", () => {
  assert.equal(summarizeCost([{ cost_usd: 1 }, { cost_usd: 2.5 }]), 3.5);
  assert.equal(summarizeCost([]), 0);
});

test("summarizeCost counts cost_upper_bound when cost_usd is unknown (timeouts)", () => {
  const rows = [
    { cost_usd: 1 },
    { cost_usd: null, cost_upper_bound: 6 },
    { cost_usd: null },
  ];
  assert.equal(summarizeCost(rows), 7);
});
