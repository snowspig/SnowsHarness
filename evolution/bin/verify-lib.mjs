// Shared task verification: overlay the fix commit's test files into the run
// worktree, then execute the task's verify command there. Deterministic —
// this is the primary signal; an LLM judge (M2) is secondary.
// Exit contract for CLI shims: 0 = pass, 1 = fail.
import fs from "node:fs";
import path from "node:path";
import { execFileSync, spawnSync } from "node:child_process";
import { parseTaskYaml } from "./task-yaml.mjs";

const GIT_TIMEOUT_MS = 30000;
const VERIFY_TIMEOUT_MS = 120000;

export function loadTask(taskDir) {
  const task = parseTaskYaml(fs.readFileSync(path.join(taskDir, "task.yaml"), "utf8"));
  // Numeric gates must be real numbers. A malformed value (e.g. an inline
  // comment that survived parsing) would NaN the timeout or the cost budget
  // and silently disable the gate — fail loudly instead.
  for (const field of ["timeout_s", "max_cost_usd"]) {
    const v = task[field];
    if (typeof v !== "number" || !Number.isFinite(v) || v <= 0) {
      throw new Error(
        `task ${task.id ?? taskDir}: ${field} must be a positive number, got ${JSON.stringify(v)}`,
      );
    }
  }
  return task;
}

// Extract each verify file from the fix commit into the worktree. This makes
// the acceptance tests available at scoring time without leaking them to the
// model (setup deleted them from the pre-commit tree).
export function overlayVerifyFiles(task, workDir) {
  for (const rel of task.verify_files) {
    const content = execFileSync(
      "git", ["-C", workDir, "show", `${task.fix_commit}:${rel}`],
      { encoding: "utf8", timeout: GIT_TIMEOUT_MS },
    );
    const dest = path.join(workDir, rel);
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.writeFileSync(dest, content);
  }
}

// Returns { pass, log } — log is the verify command's output tail (30 lines).
export function runVerify(taskDir, workDir) {
  const task = loadTask(taskDir);
  overlayVerifyFiles(task, workDir);
  const r = spawnSync(task.verify_cmd, {
    shell: true,
    cwd: workDir,
    timeout: VERIFY_TIMEOUT_MS,
    encoding: "utf8",
  });
  const log = `${r.stdout ?? ""}${r.stderr ?? ""}`;
  const tail = log.split(/\r?\n/).filter(Boolean).slice(-30).join("\n");
  return { pass: r.status === 0, log: tail };
}

// CLI shim entry: node verify.mjs <workDir>
export function cli(taskDir, workDir) {
  const { pass, log } = runVerify(taskDir, workDir);
  if (log) console.error(log);
  process.exit(pass ? 0 : 1);
}
