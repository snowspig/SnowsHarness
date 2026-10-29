#!/usr/bin/env node
// Aggregate evolution/ledger.jsonl into a markdown report (stdout + report.md).
//
//   node evolution/bin/report.mjs [--task <id>] [--variant <name>]
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const EVOLUTION_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const LEDGER = path.join(EVOLUTION_DIR, "ledger.jsonl");
const REPORT = path.join(EVOLUTION_DIR, "report.md");

export function aggregate(lines, { task, variant } = {}) {
  const groups = new Map();
  for (const s of lines) {
    if (task && s.task !== task) continue;
    if (variant && s.variant !== variant) continue;
    const key = `${s.task}|${s.variant}`;
    if (!groups.has(key)) {
      groups.set(key, {
        key, runs: 0, passes: 0, cost: 0, turns: 0, timeouts: 0, lastTs: "",
      });
    }
    const g = groups.get(key);
    g.runs++;
    if (s.verify_pass) g.passes++;
    g.cost += s.cost_usd ?? s.cost_upper_bound ?? 0;
    g.turns += s.num_turns ?? 0;
    if (s.timeout) g.timeouts++;
    if (!g.lastTs || s.timestamp > g.lastTs) g.lastTs = s.timestamp;
  }
  return [...groups.values()];
}

export function renderMarkdown(rows, { totalCost, maxCost }) {
  const lines = [
    "# Evolution Runs",
    "",
    "| task | variant | runs | pass | pass-rate | cost $ | avg turns | timeouts | last run |",
    "|---|---|---|---|---|---|---|---|---|",
  ];
  for (const r of rows.sort((a, b) => a.key.localeCompare(b.key))) {
    const [t, v] = r.key.split("|");
    const rate = r.runs ? `${Math.round((r.passes / r.runs) * 100)}%` : "-";
    const avgTurns = r.runs ? (r.turns / r.runs).toFixed(1) : "-";
    lines.push(
      `| ${t} | ${v} | ${r.runs} | ${r.passes} | ${rate} | ${r.cost.toFixed(2)} | ${avgTurns} | ${r.timeouts} | ${r.lastTs} |`,
    );
  }
  lines.push("", `Total cost: $${totalCost.toFixed(2)} (budget $${maxCost})`);
  if (totalCost > maxCost) {
    lines.push("", `WARNING: total cost $${totalCost.toFixed(2)} exceeds budget $${maxCost}`);
  }
  return lines.join("\n") + "\n";
}

function main() {
  const argv = process.argv.slice(2);
  const taskIdx = argv.indexOf("--task");
  const variantIdx = argv.indexOf("--variant");
  const filter = {
    task: taskIdx >= 0 ? argv[taskIdx + 1] : undefined,
    variant: variantIdx >= 0 ? argv[variantIdx + 1] : undefined,
  };
  const lines = fs.existsSync(LEDGER)
    ? fs.readFileSync(LEDGER, "utf8").trim().split("\n").filter(Boolean)
        .map((l) => { try { return JSON.parse(l); } catch { return null; } })
        .filter(Boolean)
    : [];
  const rows = aggregate(lines, filter);
  const totalCost = rows.reduce((s, r) => s + r.cost, 0);
  const maxCost = Number(process.env.SNOWS_EVOLVE_MAX_COST) || 20;
  const md = renderMarkdown(rows, { totalCost, maxCost });
  fs.writeFileSync(REPORT, md);
  console.log(md);
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) main();
