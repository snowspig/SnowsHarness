import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { buildEvidence, buildPrompt, parseProposal } from "../../evolution/bin/propose.mjs";

const TASK = {
  id: "sh-001",
  taskMd: "# Output-size-warning hook never fires\n\n## Symptom\nnever warns\n",
  baseScore: {
    verify_pass: false, cost_usd: 1.5, num_turns: 17,
    verify_stderr_tail: "✖ warns on content-block response\n  expected /OUTPUT SIZE WARNING/",
    final_text: "5/6 green. The remaining red test is a deliberate handoff point.",
  },
};

test("evidence pack includes symptom, score facts and the model's own claim", () => {
  const ev = buildEvidence([TASK]);
  assert.match(ev, /never warns/);
  assert.match(ev, /verify_pass: false/);
  assert.match(ev, /OUTPUT SIZE WARNING/);
  assert.match(ev, /deliberate handoff point/);
});

test("evidence pack never leaks the verify command or fix commit", () => {
  const ev = buildEvidence([TASK]);
  assert.doesNotMatch(ev, /verify_cmd/);
  assert.doesNotMatch(ev, /fix_commit/);
});

test("prompt constrains edits to rules/agents/commands and demands generalization", () => {
  const p = buildPrompt([TASK]);
  assert.match(p, /rules\/|agents\/|commands\//);
  assert.match(p, /Generalization/);
  assert.match(p, /proposal\.md/);
});

test("parseProposal extracts the three required sections", () => {
  const md = "## Changes\n- rules/x.md: added a line\n\n## Why\nbecause base failed\n\n## Generalization\nalways handle every input shape\n";
  const parsed = parseProposal(md);
  assert.equal(parsed.ok, true);
  assert.match(parsed.generalization, /input shape/);
});

test("parseProposal rejects a proposal without generalization", () => {
  const parsed = parseProposal("## Changes\n- rules/x.md: tweak\n\n## Why\nbecause\n");
  assert.equal(parsed.ok, false);
});

test("buildPrompt with a staging dir shows per-file budget headroom", (t) => {
  const staging = fs.mkdtempSync(path.join(os.tmpdir(), "propose-budget-"));
  t.after(() => fs.rmSync(staging, { recursive: true, force: true }));
  fs.mkdirSync(path.join(staging, "rules", "common"), { recursive: true });
  fs.writeFileSync(
    path.join(staging, "rules", "common", "collaboration.md"),
    "x".repeat(1233),
  );
  const p = buildPrompt([TASK], staging);
  assert.match(p, /bytes of headroom/);
  assert.match(p, /1233\/1300/);
  assert.match(p, /paid for by cutting/);
});

test("buildPrompt without a staging dir omits the budget section", () => {
  const p = buildPrompt([TASK]);
  assert.doesNotMatch(p, /bytes of headroom/);
});
