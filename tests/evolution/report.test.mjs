import { test } from "node:test";
import assert from "node:assert/strict";
import { aggregate, renderMarkdown } from "../../evolution/bin/report.mjs";

const LEDGER = [
  { task: "sr-001", variant: "base", verify_pass: true, cost_usd: 1.0, num_turns: 10, timestamp: "2026-10-28T10:00:00Z", timeout: false },
  { task: "sr-001", variant: "base", verify_pass: false, cost_usd: 2.0, num_turns: 20, timestamp: "2026-10-28T11:00:00Z", timeout: false },
  { task: "sr-001", variant: "cand", verify_pass: true, cost_usd: 1.5, num_turns: 8, timestamp: "2026-10-28T12:00:00Z", timeout: false },
  { task: "sh-001", variant: "base", verify_pass: false, cost_usd: 0.5, num_turns: 40, timestamp: "2026-10-28T13:00:00Z", timeout: true },
];

test("aggregate groups by task|variant with runs/passes/cost", () => {
  const rows = aggregate(LEDGER);
  const srBase = rows.find((r) => r.key === "sr-001|base");
  assert.equal(srBase.runs, 2);
  assert.equal(srBase.passes, 1);
  assert.ok(Math.abs(srBase.cost - 3.0) < 1e-9);
  assert.equal(srBase.lastTs, "2026-10-28T11:00:00Z");

  const sh = rows.find((r) => r.key === "sh-001|base");
  assert.equal(sh.timeouts, 1);
});

test("aggregate filters by task and variant", () => {
  const rows = aggregate(LEDGER, { task: "sr-001", variant: "cand" });
  assert.equal(rows.length, 1);
  assert.equal(rows[0].runs, 1);
});

test("renderMarkdown produces a table with a row per group", () => {
  const md = renderMarkdown(aggregate(LEDGER), { totalCost: 5.0, maxCost: 20 });
  assert.match(md, /\| task \| variant \| runs \| pass \|/);
  assert.match(md, /sr-001 \| base \| 2 \| 1/);
  assert.doesNotMatch(md, /WARNING/);
});

test("renderMarkdown warns when total cost exceeds budget", () => {
  const md = renderMarkdown(aggregate(LEDGER), { totalCost: 25, maxCost: 20 });
  assert.match(md, /WARNING.*25.*20/);
});
