import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { REPO_ROOT } from "../helpers/run-hook.mjs";

const FAKE = path.join(REPO_ROOT, "tests", "fixtures", "fake-claude.mjs");

function tmpDir(t, prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function ledgerRows(file) {
  if (!fs.existsSync(file)) return [];
  return fs.readFileSync(file, "utf8").trim().split("\n").filter(Boolean).map(JSON.parse);
}

test("judge.mjs records its cost in the ledger", (t) => {
  const dir = tmpDir(t, "judge-cost-");
  const ledger = path.join(dir, "ledger.jsonl");
  const a = path.join(dir, "a.md");
  const b = path.join(dir, "b.md");
  fs.writeFileSync(a, "output A");
  fs.writeFileSync(b, "output B");

  execFileSync(process.execPath, [
    path.join(REPO_ROOT, "evolution", "bin", "judge.mjs"),
    "--a", a, "--b", b, "--out", path.join(dir, "judge-x.json"),
  ], {
    encoding: "utf8",
    env: { ...process.env, SNOWS_JUDGE_CMD: `node ${JSON.stringify(FAKE)}`, SNOWS_EVOLVE_LEDGER: ledger },
    timeout: 60000,
  });

  const rows = ledgerRows(ledger);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].variant, "judge");
  assert.equal(rows[0].task, "x");
  assert.equal(rows[0].cost_usd, 0.42);
});

test("propose.mjs records its cost in the ledger", (t) => {
  const dir = tmpDir(t, "propose-cost-");
  const ledger = path.join(dir, "ledger.jsonl");
  const staging = path.join(dir, "staging");
  fs.mkdirSync(staging, { recursive: true });
  fs.writeFileSync(path.join(staging, "evidence.json"), JSON.stringify([
    { id: "sh-001", taskMd: "symptom", baseScore: { verify_pass: false, cost_usd: 1, num_turns: 5, verify_stderr_tail: "", final_text: "" } },
  ]));

  execFileSync(process.execPath, [
    path.join(REPO_ROOT, "evolution", "bin", "propose.mjs"),
    "--staging", staging, "--tasks", "sh-001",
  ], {
    encoding: "utf8",
    env: { ...process.env, SNOWS_PROPOSE_CMD: `node ${JSON.stringify(FAKE)}`, SNOWS_EVOLVE_LEDGER: ledger },
    timeout: 60000,
  });

  const rows = ledgerRows(ledger);
  assert.equal(rows.length, 1);
  assert.equal(rows[0].variant, "propose");
  assert.equal(rows[0].task, "sh-001");
  assert.equal(rows[0].cost_usd, 0.42);
  // A fake proposer writes no proposal.md — the generalization gate must fail.
  assert.equal(rows[0].timeout, false);
});
