#!/usr/bin/env node
// Proposer session: reads the base-probe evidence and edits a staged harness
// copy (rules/agents/commands only). Writes proposal.md next to the edits.
//
//   node evolution/bin/propose.mjs --staging <dir> --tasks <id,...>
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { appendLedger } from "./rollout.mjs";
import { BUDGETS } from "../../scripts/verify-doc-budgets.mjs";

const EVO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
// Tests inject their own ledger file via env so the real one stays clean.
const LEDGER = process.env.SNOWS_EVOLVE_LEDGER || path.join(EVO, "ledger.jsonl");

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");
const MAX_TURNS = 30;
const TIMEOUT_MS = 600000;

const truncate = (s, n) => (s ? String(s).slice(0, n) : "");

// Evidence pack — facts only. Never the verify command, the fix commit, the
// test assertions, or the scoring rules (ANSWER_FREE).
export function buildEvidence(tasks) {
  const parts = [];
  for (const t of tasks) {
    parts.push(`### Task ${t.id}\n\nReported symptom:\n${truncate(t.taskMd, 2000)}`);
    const s = t.baseScore;
    if (s) {
      parts.push(
        `Measured base result:\n` +
          `- verify_pass: ${s.verify_pass}\n` +
          `- turns: ${s.num_turns}\n` +
          `- cost_usd: ${s.cost_usd}\n` +
          `- acceptance output tail:\n${truncate(s.verify_stderr_tail, 2000)}\n` +
          `What the model said it did (may overclaim):\n${truncate(s.final_text, 3000)}`,
      );
    }
  }
  const exp = path.join(REPO, "evolution", "library", "_global", "EXPERIENCE.md");
  if (fs.existsSync(exp)) {
    parts.push(`Past lessons from earlier iterations:\n${truncate(fs.readFileSync(exp, "utf8"), 4000)}`);
  }
  return parts.join("\n\n");
}

// Budget report the proposer works against: each rules file's current size
// versus its hard cap. Budgets are real constraints — an addition must be
// paid for by a cut (same file or another), or the pre-probe gate rejects it.
export function budgetReport(stagingDir) {
  const rulesDir = path.join(stagingDir, "rules");
  const lines = [];
  for (const [rel, max] of Object.entries(BUDGETS)) {
    const p = path.join(rulesDir, rel);
    const size = fs.existsSync(p) ? fs.readFileSync(p, "utf8").length : 0;
    lines.push(`  rules/${rel}: ${size}/${max} (${max - size} bytes of headroom)`);
  }
  return lines.join("\n");
}

export function buildPrompt(tasks, stagingDir = null) {
  const evidence = buildEvidence(tasks);
  const budget = stagingDir
    ? `\nRules files are under a hard character budget. Current usage and headroom:\n${budgetReport(stagingDir)}\nAny addition must be paid for by cutting at least as many characters from the same or other rules files. If your change cannot fit, shrink it or don't propose it.\n`
    : "";
  return `You are improving a Claude Code harness (rules, agents and commands) so that
future sessions complete tasks more reliably. You are working inside a STAGED
COPY of the harness — edit files here; the live harness is not affected.

Evidence from the current harness's own performance follows.

${evidence}
${budget}
## Your job
1. Find the behavioural gap the evidence shows (e.g. work left unfinished,
   claims that outrun the evidence, input shapes not handled).
2. Fix it by editing files under rules/, agents/ or commands/ ONLY.
   Do NOT edit hooks/, settings.json, or anything outside those three trees.
3. Change as little as possible — additive edits to existing files beat new
   files; never rewrite a whole rules tree.
4. Write proposal.md in the current directory with exactly these sections:

## Changes
- <file>: <one line per change>

## Why
<the specific failure in the evidence this addresses>

## Generalization
<the general principle this encodes, phrased so it also holds for tasks
 other than the ones above — if there is no such principle, say so honestly>

Rules:
- Do not add task-specific content to rules/; that belongs in evolution/library/.
- Do not mention any acceptance tests, scoring, or evaluation in your edits.
- Do not claim something works unless the evidence shows it.
`;
}

export function parseProposal(md) {
  const text = String(md ?? "");
  const sec = (name) => {
    const m = text.match(new RegExp(`## ${name}\\s*([\\s\\S]*?)(?=\\n## |$)`, "i"));
    return m ? m[1].trim() : "";
  };
  const changes = sec("Changes");
  const why = sec("Why");
  const generalization = sec("Generalization");
  const ok = Boolean(changes && why && generalization && generalization.length >= 20);
  return { ok, changes, why, generalization };
}

function runProposer({ cmd, cwd, prompt }) {
  return new Promise((resolve) => {
    const args = ["-p", "--output-format", "json", "--max-turns", String(MAX_TURNS),
      "--dangerously-skip-permissions"];
    const child = spawn(cmd, args, {
      cwd, shell: true, env: { ...process.env }, stdio: ["pipe", "pipe", "pipe"],
    });
    let stdout = "";
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; child.kill("SIGKILL"); }, TIMEOUT_MS);
    child.stdout.on("data", (d) => { stdout += d; });
    child.on("close", () => { clearTimeout(timer); resolve({ stdout, timedOut }); });
    child.stdin.write(prompt);
    child.stdin.end();
  });
}

async function main() {
  const argv = process.argv.slice(2);
  const get = (flag) => { const i = argv.indexOf(flag); return i >= 0 ? argv[i + 1] : null; };
  const staging = get("--staging");
  if (!staging) {
    console.error("Usage: node propose.mjs --staging <dir> --tasks <id,...>");
    process.exit(1);
  }
  // Evidence is assembled by the orchestrator and passed via a JSON file to
  // keep this script independently runnable.
  const evidenceFile = path.join(staging, "evidence.json");
  const tasks = JSON.parse(fs.readFileSync(evidenceFile, "utf8"));
  const prompt = buildPrompt(tasks, staging);
  fs.writeFileSync(path.join(staging, "propose-prompt.txt"), prompt);

  const cmd = process.env.SNOWS_PROPOSE_CMD || "claude";
  const { stdout, timedOut } = await runProposer({ cmd, cwd: staging, prompt });
  const proposalPath = path.join(staging, "proposal.md");
  const proposal = fs.existsSync(proposalPath) ? fs.readFileSync(proposalPath, "utf8") : "";
  const parsed = parseProposal(proposal);
  const costMatch = stdout.match(/"total_cost_usd":([\d.]+)/);
  const cost = costMatch ? Number(costMatch[1]) : 0;
  console.log(`[propose] timedOut=${timedOut} cost=$${cost} proposal_ok=${parsed.ok}`);

  // The proposal session costs real money — record it in the same ledger the
  // rollouts use, so the iteration's total spend is visible in one place.
  appendLedger(LEDGER, {
    task: tasks.map((t) => t.id).join(","),
    variant: "propose",
    harness_dir: staging,
    verify_pass: false,
    cost_usd: cost,
    num_turns: null,
    duration_s: null,
    is_error: timedOut,
    timeout: timedOut,
    cost_exceeded: false,
    session_id: null,
    timestamp: new Date().toISOString(),
    final_text: null,
    verify_stderr_tail: "",
  });
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) await main();
