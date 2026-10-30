#!/usr/bin/env node
// One evolution iteration: base probe → propose → candidate probe → blind
// judge → two adoption gates → land on a branch for human review.
//
//   node evolution/bin/evolve.mjs [--with-task <id>] [--dry] [--max-cost <n>]
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { loadTask } from "./verify-lib.mjs";
import { hashHarness, makeKey, readCache, writeCache } from "./cache.mjs";
import { parseProposal } from "./propose.mjs";
import { anonymize } from "./judge.mjs";
import { computeDiff, landOnBranch } from "./adopt.mjs";
import { runGates, resolveGates } from "../../scripts/verify-gates.mjs";

const EVO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const REPO = path.resolve(EVO, "..");
const TASKS_DIR = path.join(EVO, "tasks");
const RUNS_DIR = path.join(EVO, "runs");
const LEDGER = path.join(EVO, "ledger.jsonl");
const CACHE = path.join(EVO, "cache.json");
const STAGING = path.join(EVO, "staging");
const LIBRARY = path.join(EVO, "library");
const DEFAULT_TASKS = ["sh-001", "qb-001"];

// ---------- pure functions (unit-tested) ----------

export function selectTasks(allTasks, extra) {
  const ids = new Set([...DEFAULT_TASKS, ...extra]);
  return allTasks.filter((t) => ids.has(t.id));
}

export function decideAdoption(base, cand, judges, { generalizationOk, gateOk }) {
  if (!generalizationOk) return { adopted: false, reason: "proposal failed the generalization gate" };
  if (!gateOk) return { adopted: false, reason: "candidate failed the pre-probe gates (tests/doc budget)" };
  for (const [id, b] of Object.entries(base)) {
    const c = cand[id];
    if (!c) return { adopted: false, reason: `candidate has no result for ${id}` };
    if (b.verify_pass && !c.verify_pass) {
      return { adopted: false, reason: `regression: ${id} passed for base but fails for candidate` };
    }
  }
  for (const [id, pick] of Object.entries(judges)) {
    // A tie does NOT veto: when base already passes and the candidate also
    // passes with no regression, two complete solutions legitimately score
    // equal — refusing those would make the loop unable to adopt anything.
    // The judge's authority is the veto: it blocks a candidate whose output
    // it actively judges worse than base.
    if (pick === "base") {
      return { adopted: false, reason: `judge preferred the base output on ${id}` };
    }
  }
  return { adopted: true, reason: "strict Pareto on deterministic verify; no judge preferred base" };
}

export function summarizeCost(rows) {
  // Timed-out runs record cost_upper_bound instead of cost_usd — count the
  // bound so the budget gate stays conservative about unknown spend.
  return rows.reduce((s, r) => s + (r?.cost_usd ?? r?.cost_upper_bound ?? 0), 0);
}

// ---------- side effects ----------

const sh = (cmd) => execFileSync(cmd, { encoding: "utf8", shell: true });

function ledgerRows() {
  if (!fs.existsSync(LEDGER)) return [];
  return fs.readFileSync(LEDGER, "utf8").trim().split("\n").filter(Boolean)
    .map((l) => { try { return JSON.parse(l); } catch { return null; } })
    .filter(Boolean);
}

function taskDirFor(id) {
  const dir = fs.readdirSync(TASKS_DIR).find(
    (d) => !d.startsWith("_") && loadTask(path.join(TASKS_DIR, d)).id === id,
  );
  return path.join(TASKS_DIR, dir);
}

function runRollout(taskDir, variant, harnessDir) {
  sh(`node ${path.join(EVO, "bin", "rollout.mjs")} ${taskDir} --variant ${variant}` +
    (harnessDir ? ` --harness ${harnessDir}` : ""));
  const id = loadTask(taskDir).id;
  const match = fs.readdirSync(RUNS_DIR)
    .filter((n) => n.startsWith(`${id}-${variant}-`))
    .sort()
    .at(-1);
  if (!match) throw new Error(`no run dir for ${id} ${variant}`);
  const runDir = path.join(RUNS_DIR, match);
  return {
    runDir,
    score: JSON.parse(fs.readFileSync(path.join(runDir, "score.json"), "utf8")),
    final: fs.readFileSync(path.join(runDir, "final.md"), "utf8"),
  };
}

// The candidate's rules must fit the budget; hooks are untouched by the
// proposer so the repo's own test suite stays representative. The pre-evolve
// gate set lives in the shared registry — one answer to "what must pass".
async function candidateGatesPass(staging) {
  const names = resolveGates("pre-evolve").map((g) => g.name);
  const r = await runGates(names, undefined, { rulesDir: path.join(staging, "rules") });
  for (const res of r.results) {
    console.log(`  ${res.ok ? "ok  " : "FAIL"} ${res.name.padEnd(22)} ${res.message}`);
  }
  return r.ok;
}

function appendLibrary(tasks, proposal, base, cand, cost) {
  fs.mkdirSync(path.join(LIBRARY, "_global"), { recursive: true });
  const exp = path.join(LIBRARY, "_global", "EXPERIENCE.md");
  const stamp = new Date().toISOString().slice(0, 10);
  const lines = [
    `## ${stamp} — adopted harness change`, "", proposal.changes, "",
    `Why: ${proposal.why}`, "", `Generalization: ${proposal.generalization}`, "",
    `Evidence: ${tasks.map((t) => `${t.id} base=${base[t.id]?.verify_pass} cand=${cand[t.id]?.verify_pass}`).join(", ")} (cost $${cost.toFixed(2)})`,
    "",
  ];
  fs.appendFileSync(exp, lines.join("\n"));
}

async function main() {
  const argv = process.argv.slice(2);
  const dry = argv.includes("--dry");
  const withIdx = argv.indexOf("--with-task");
  const extra = withIdx >= 0 ? [argv[withIdx + 1]] : [];
  const maxIdx = argv.indexOf("--max-cost");
  const maxCost = maxIdx >= 0
    ? Number(argv[maxIdx + 1])
    : Number(process.env.SNOWS_EVOLVE_MAX_COST) || 20;

  const allTasks = fs.readdirSync(TASKS_DIR)
    .filter((d) => !d.startsWith("_"))
    .map((d) => loadTask(path.join(TASKS_DIR, d)))
    .filter(Boolean);
  const tasks = selectTasks(allTasks, extra);
  if (tasks.length === 0) { console.error("[evolve] no tasks selected"); process.exit(1); }

  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  const iterDir = path.join(RUNS_DIR, `evolve-${stamp}`);
  fs.mkdirSync(iterDir, { recursive: true });
  const ledgerBefore = ledgerRows().length;

  // 1-2. base probes (cache-aware; dry uses cached or mock scores)
  const harnessHash = hashHarness(REPO);
  const base = {};
  const baseRuns = {};
  for (const task of tasks) {
    const taskDir = taskDirFor(task.id);
    const key = makeKey(harnessHash, task);
    const cached = readCache(CACHE, key);
    if (cached) {
      console.log(`[evolve] base ${task.id}: cache hit`);
      base[task.id] = cached.score ?? cached;
      baseRuns[task.id] = { final: cached.final ?? "" };
      continue;
    }
    if (dry) {
      console.log(`[evolve] base ${task.id}: dry mode, mock score`);
      base[task.id] = { verify_pass: false, cost_usd: 0, num_turns: 0, final_text: "(dry)" };
      baseRuns[task.id] = { final: "(dry) base output" };
      continue;
    }
    console.log(`[evolve] base ${task.id}: probing`);
    const r = runRollout(taskDir, "base", null);
    base[task.id] = r.score;
    baseRuns[task.id] = r;
    // Cache the score AND the final output — the judge compares outputs, so a
    // cache hit without the base final would make the comparison meaningless.
    writeCache(CACHE, key, { score: r.score, final: r.final });
  }

  // 3. stage candidate copy — TWO copies: a pristine reference and the working
  // one the proposer edits. The diff between them is the proposer's edits
  // alone; diffing against the repo would also capture drift between the
  // live harness and the repo (e.g. rules deleted here but still deployed).
  const staging = path.join(STAGING, `candidate-${stamp}`);
  const pristine = path.join(STAGING, `pristine-${stamp}`);
  fs.mkdirSync(path.dirname(staging), { recursive: true });
  sh(`node ${path.join(EVO, "bin", "stage-harness.mjs")} ${staging}`);
  sh(`node ${path.join(EVO, "bin", "stage-harness.mjs")} ${pristine}`);

  // 4. propose
  const evidence = tasks.map((t) => ({
    id: t.id,
    taskMd: fs.readFileSync(path.join(taskDirFor(t.id), "task.md"), "utf8"),
    baseScore: base[t.id],
  }));
  fs.writeFileSync(path.join(staging, "evidence.json"), JSON.stringify(evidence, null, 2));
  const proposeCmd = dry
    ? `node ${path.join(REPO, "tests", "fixtures", "mock-propose.mjs")}`
    : (process.env.SNOWS_PROPOSE_CMD || `node ${path.join(EVO, "bin", "propose.mjs")}`);
  sh(`${proposeCmd} --staging ${staging} --tasks ${tasks.map((t) => t.id).join(",")}`);

  const proposalPath = path.join(staging, "proposal.md");
  const proposalMd = fs.existsSync(proposalPath) ? fs.readFileSync(proposalPath, "utf8") : "";
  const proposal = parseProposal(proposalMd);
  fs.writeFileSync(path.join(iterDir, "proposal.md"), proposalMd);
  if (!proposal.ok) {
    console.log("[evolve] proposal failed the generalization gate — abandoning");
    fs.writeFileSync(path.join(iterDir, "decision.json"),
      JSON.stringify({ adopted: false, reason: "generalization gate" }, null, 2));
    return;
  }

  // 5. pre-probe gates on the candidate
  const gateOk = await candidateGatesPass(staging);
  if (!gateOk) {
    console.log("[evolve] candidate failed pre-probe gates — abandoning");
    fs.writeFileSync(path.join(iterDir, "decision.json"),
      JSON.stringify({ adopted: false, reason: "candidate gates" }, null, 2));
    return;
  }

  // 6. candidate probes
  const cand = {};
  const candRuns = {};
  for (const task of tasks) {
    if (dry) {
      cand[task.id] = { verify_pass: true, cost_usd: 0, num_turns: 0 };
      candRuns[task.id] = { final: "(dry) candidate output" };
      continue;
    }
    const r = runRollout(taskDirFor(task.id), "cand", staging);
    cand[task.id] = r.score;
    candRuns[task.id] = r;
  }

  // 7. blind judge per task
  const judges = {};
  for (const task of tasks) {
    const map = anonymize(["base", "cand"], `${task.id}-${stamp}`);
    const judgeCmd = dry
      ? `node ${path.join(REPO, "tests", "fixtures", "mock-judge.mjs")}`
      : (process.env.SNOWS_JUDGE_CMD || `node ${path.join(EVO, "bin", "judge.mjs")}`);
    const aFile = path.join(iterDir, `judge-${task.id}-A.md`);
    const bFile = path.join(iterDir, `judge-${task.id}-B.md`);
    fs.writeFileSync(aFile, baseRuns[task.id]?.final ?? "(no base run cached)");
    fs.writeFileSync(bFile, candRuns[task.id]?.final ?? "(no candidate run)");
    sh(`${judgeCmd} --a ${aFile} --b ${bFile} --out ${path.join(iterDir, `judge-${task.id}.json`)} ` +
      `--task-md ${path.join(taskDirFor(task.id), "task.md")}`);
    const verdict = JSON.parse(fs.readFileSync(path.join(iterDir, `judge-${task.id}.json`), "utf8"));
    judges[task.id] = verdict.pick === "tie" ? "tie" : map.get(verdict.pick);
    fs.writeFileSync(path.join(iterDir, `judge-${task.id}.json`),
      JSON.stringify({ ...verdict, mapped: judges[task.id] }, null, 2));
  }

  // 8. adoption decision
  const decision = decideAdoption(base, cand, judges, { generalizationOk: proposal.ok, gateOk });
  const cost = summarizeCost(ledgerRows().slice(ledgerBefore));
  fs.writeFileSync(path.join(iterDir, "decision.json"),
    JSON.stringify({ ...decision, cost }, null, 2));

  if (!decision.adopted) {
    console.log(`[evolve] not adopted: ${decision.reason}`);
    return;
  }
  if (cost > maxCost) {
    console.log(`[evolve] not adopted: cost $${cost.toFixed(2)} exceeds budget $${maxCost}`);
    fs.writeFileSync(path.join(iterDir, "decision.json"),
      JSON.stringify({ ...decision, adopted: false, reason: "cost budget" }, null, 2));
    return;
  }

  // 9. land on a branch + library (never in dry — a mechanism test must not
  // create branches)
  if (dry) {
    console.log(`[evolve] dry: would adopt — skipping branch creation`);
    return;
  }
  const diffs = computeDiff(pristine, staging);
  const branch = `evolution/${new Date().toISOString().slice(0, 10)}-${Date.now().toString(36)}`;
  const message = [
    "feat: harness improvement proposed by the evolution loop", "",
    proposal.changes, "", "Why:", proposal.why, "", "Generalization:", proposal.generalization,
  ].join("\n");
  landOnBranch(REPO, branch, diffs, message);
  appendLibrary(tasks, proposal, base, cand, cost);
  console.log(`[evolve] adopted — branch ${branch} (cost $${cost.toFixed(2)})`);
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  try {
    main();
  } catch (e) {
    console.error("[evolve] failed:", e.message);
    process.exit(1);
  }
}
