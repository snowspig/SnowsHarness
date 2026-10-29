#!/usr/bin/env node
// Rollout: run one evolution task once under one harness variant.
//
//   node evolution/bin/rollout.mjs <taskDir> [--variant base] [--harness <dir>] [--clean]
//
// Flow: git worktree at pre_commit (acceptance tests deleted) → headless
// claude -p with CLAUDE_CONFIG_DIR pointed at the harness dir → deterministic
// verify → score.json + ledger.jsonl append. Exit 0 = rollout completed
// (verify pass OR fail is a completed measurement); exit 1 = infra failure.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn, execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { loadTask, runVerify } from "./verify-lib.mjs";

const EVOLUTION_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const RUNS_DIR = path.join(EVOLUTION_DIR, "runs");
const LEDGER = path.join(EVOLUTION_DIR, "ledger.jsonl");
const MAX_TURNS = 40;
const CLEAN_AFTER_DAYS = 30;

// ---------- pure functions (unit-tested) ----------

export function parseArgs(argv) {
  const a = { taskDir: null, variant: "base", harness: null, clean: false };
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--variant") a.variant = argv[++i];
    else if (argv[i] === "--harness") a.harness = argv[++i];
    else if (argv[i] === "--clean") a.clean = true;
    else a.taskDir = argv[i];
  }
  return a;
}

// The CLI prints stray warning lines before the final result object; scan
// from the end for the last line that parses as a JSON object.
export function parseClaudeResult(stdout) {
  for (const line of String(stdout).split(/\r?\n/).reverse()) {
    const trimmed = line.trim();
    if (!trimmed.startsWith("{")) continue;
    try {
      const obj = JSON.parse(trimmed);
      if (obj && typeof obj === "object") return obj;
    } catch { /* keep scanning */ }
  }
  return null;
}

export function buildScore(task, variant, harnessDir, result, verify, { timedOut, usageAtTimeout } = {}) {
  const costExceeded =
    result && typeof result.total_cost_usd === "number" && result.total_cost_usd > task.max_cost_usd;
  return {
    task: task.id,
    variant,
    harness_dir: harnessDir,
    verify_pass: !timedOut && !costExceeded && verify?.pass === true,
    // A timed-out session did spend money but never emitted the result
    // envelope — record null (unknown) plus a conservative upper bound so
    // budget accounting stays honest instead of silently counting 0.
    cost_usd: result?.total_cost_usd ?? null,
    cost_upper_bound: timedOut ? task.max_cost_usd : null,
    usage_at_timeout: usageAtTimeout ?? null,
    num_turns: result?.num_turns ?? null,
    duration_s: result ? Math.round((result.duration_ms ?? 0) / 1000) : null,
    is_error: result?.is_error ?? null,
    timeout: timedOut,
    cost_exceeded: costExceeded,
    session_id: result?.session_id ?? null,
    timestamp: new Date().toISOString(),
    final_text: result?.result ?? null,
    verify_stderr_tail: verify?.log ?? "",
  };
}

export function appendLedger(file, score) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, JSON.stringify(score) + "\n");
}

// ---------- side effects ----------

function setupWorktree(task, runDir) {
  const work = path.join(runDir, "work");
  execFileSync("git", ["-C", task.repo, "worktree", "add", "--detach", work, task.pre_commit], {
    encoding: "utf8", timeout: 120000,
  });
  // The model must not read the acceptance tests — remove them from pre state.
  for (const rel of task.verify_files) {
    fs.rmSync(path.join(work, rel), { force: true });
  }
  return work;
}

// Windows: killing the cmd.exe shell leaves the node grandchild alive; use
// taskkill /T for a tree kill. POSIX: SIGKILL is enough.
function treeKill(child) {
  if (process.platform === "win32" && child.pid) {
    spawn("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
  } else {
    child.kill("SIGKILL");
  }
}

// On timeout the CLI never emits the result envelope, but the session
// transcript (under the harness config dir) holds per-message usage. Claude
// Code munges the working directory into a project folder name by replacing
// every non-alphanumeric character with '-'.
export function extractUsageAtTimeout(harnessDir, workDir) {
  const munged = workDir.replace(/[^a-zA-Z0-9]/g, "-");
  const projDir = path.join(harnessDir, "projects", munged);
  try {
    const files = fs.readdirSync(projDir).filter((f) => f.endsWith(".jsonl"))
      .map((f) => ({ f, m: fs.statSync(path.join(projDir, f)).mtimeMs }))
      .sort((a, b) => b.m - a.m);
    if (files.length === 0) return null;
    const lines = fs.readFileSync(path.join(projDir, files[0].f), "utf8")
      .trim().split("\n")
      .map((l) => { try { return JSON.parse(l); } catch { return null; } })
      .filter(Boolean);
    const usage = { assistantMessages: 0, outputTokens: 0, inputTokens: 0 };
    for (const l of lines) {
      if (l.type !== "assistant") continue;
      const u = l.message?.usage;
      if (!u) continue;
      usage.assistantMessages++;
      usage.outputTokens += u.output_tokens ?? 0;
      usage.inputTokens += (u.input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0) +
        (u.cache_read_input_tokens ?? 0);
    }
    return usage;
  } catch {
    return null;
  }
}

function runClaude({ cmd, cwd, prompt, timeoutMs, harnessDir }) {
  return new Promise((resolve) => {
    const args = [
      "-p", "--output-format", "json", "--max-turns", String(MAX_TURNS),
      "--dangerously-skip-permissions",
    ];
    const child = spawn(cmd, args, {
      cwd,
      shell: true, // claude is a .cmd shim on Windows; prompt goes via stdin
      env: { ...process.env, CLAUDE_CONFIG_DIR: harnessDir },
      stdio: ["pipe", "pipe", "pipe"],
    });
    let stdout = "";
    let timedOut = false;
    const timer = setTimeout(() => { timedOut = true; treeKill(child); }, timeoutMs);
    child.stdout.on("data", (d) => { stdout += d; });
    child.on("error", () => { clearTimeout(timer); resolve({ stdout, timedOut: true, spawnError: true }); });
    child.on("close", () => { clearTimeout(timer); resolve({ stdout, timedOut, spawnError: false }); });
    child.stdin.write(prompt);
    child.stdin.end();
  });
}

async function cleanOldRuns(taskRepos) {
  const cutoff = Date.now() - CLEAN_AFTER_DAYS * 24 * 3600 * 1000;
  if (fs.existsSync(RUNS_DIR)) {
    for (const name of fs.readdirSync(RUNS_DIR)) {
      const dir = path.join(RUNS_DIR, name);
      try {
        if (fs.statSync(dir).mtimeMs < cutoff) fs.rmSync(dir, { recursive: true, force: true });
      } catch { /* racing another run — leave it */ }
    }
  }
  for (const repo of taskRepos) {
    try { execFileSync("git", ["-C", repo, "worktree", "prune"]); } catch { /* fine */ }
  }
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  if (args.clean) {
    const repos = [];
    const tasksDir = path.join(EVOLUTION_DIR, "tasks");
    for (const d of fs.readdirSync(tasksDir)) {
      const y = path.join(tasksDir, d, "task.yaml");
      if (fs.existsSync(y)) {
        try { repos.push(loadTask(path.join(tasksDir, d)).repo); } catch { /* skip */ }
      }
    }
    await cleanOldRuns(repos);
    console.log("[rollout] cleaned runs older than", CLEAN_AFTER_DAYS, "days");
    return;
  }
  if (!args.taskDir) {
    console.error("Usage: node rollout.mjs <taskDir> [--variant base] [--harness <dir>] [--clean]");
    process.exit(1);
  }

  const task = loadTask(args.taskDir);
  const harnessDir = args.harness ?? path.join(os.homedir(), ".claude");
  const stamp = new Date().toISOString().replace(/[:.]/g, "-").slice(0, 19);
  const runDir = path.join(RUNS_DIR, `${task.id}-${args.variant}-${stamp}-${process.pid}`);
  fs.mkdirSync(runDir, { recursive: true });

  console.log(`[rollout] ${task.id} variant=${args.variant} harness=${harnessDir}`);
  let work;
  try {
    work = setupWorktree(task, runDir);
  } catch (e) {
    console.error("[rollout] worktree setup failed:", e.message);
    process.exit(1);
  }

  const prompt = fs.readFileSync(path.join(args.taskDir, "task.md"), "utf8");
  const claudeCmd = process.env.SNOWS_CLAUDE_CMD || "claude";
  const { stdout, timedOut, spawnError } = await runClaude({
    cmd: claudeCmd, cwd: work, prompt,
    timeoutMs: task.timeout_s * 1000, harnessDir,
  });
  if (spawnError) {
    console.error(`[rollout] failed to spawn: ${claudeCmd}`);
    process.exit(1);
  }

  const result = parseClaudeResult(stdout);
  fs.writeFileSync(path.join(runDir, "result.json"), JSON.stringify(result ?? { raw: stdout.slice(-4000) }, null, 2));
  fs.writeFileSync(path.join(runDir, "final.md"), String(result?.result ?? ""));

  let verify = null;
  let usageAtTimeout = null;
  if (timedOut) {
    console.error("[rollout] TIMEOUT after", task.timeout_s, "s — verify skipped");
    usageAtTimeout = extractUsageAtTimeout(harnessDir, work);
    if (usageAtTimeout) {
      console.error(`[rollout] timed-out session used ~${usageAtTimeout.outputTokens} output tokens ` +
        `over ${usageAtTimeout.assistantMessages} assistant turns`);
    }
  } else {
    verify = runVerify(args.taskDir, work);
  }

  const score = buildScore(task, args.variant, harnessDir, result, verify, { timedOut, usageAtTimeout });
  fs.writeFileSync(path.join(runDir, "score.json"), JSON.stringify(score, null, 2));
  appendLedger(LEDGER, score);

  console.log(`[rollout] verify_pass=${score.verify_pass} cost=$${score.cost_usd} turns=${score.num_turns} run=${path.basename(runDir)}`);
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) await main();
