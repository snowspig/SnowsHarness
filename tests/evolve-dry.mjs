// tests/evolve-dry.mjs
// DryRun: drive the full rollout pipeline for every task with the mock CLI.
// Zero API calls. Verifies: run artifacts exist, score fields complete,
// verify_pass true, ledger rows appended, report renders. Exit 1 on any gap.
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { parseTaskYaml } from "../evolution/bin/task-yaml.mjs";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const TASKS = path.join(REPO, "evolution", "tasks");
const MOCK_CMD = `node ${path.join(REPO, "tests", "fixtures", "mock-claude.mjs")}`;
const LEDGER = path.join(REPO, "evolution", "ledger.jsonl");
const ledgerBefore = fs.existsSync(LEDGER)
  ? fs.readFileSync(LEDGER, "utf8").split("\n").filter(Boolean).length
  : 0;

const taskDirs = fs.readdirSync(TASKS)
  .filter((d) => !d.startsWith("_")) // _TEMPLATE is a template, not a task
  .filter((d) => fs.existsSync(path.join(TASKS, d, "task.yaml")))
  .map((d) => path.join(TASKS, d));

let failures = 0;
const fail = (msg) => { console.error(`  FAIL ${msg}`); failures++; };

for (const taskDir of taskDirs) {
  // Run dirs are named by the yaml id ("qb-001"), not the directory slug.
  const id = parseTaskYaml(fs.readFileSync(path.join(taskDir, "task.yaml"), "utf8")).id;
  console.log(`[dry] ${id}`);
  const r = spawnSync(
    process.execPath,
    [path.join(REPO, "evolution", "bin", "rollout.mjs"), taskDir, "--variant", "mock"],
    {
      encoding: "utf8",
      timeout: 120000,
      env: {
        ...process.env,
        SNOWS_CLAUDE_CMD: MOCK_CMD,
        MOCK_TASK_DIR: taskDir,
        MOCK_FIX: id,
      },
    },
  );
  if (r.status !== 0) { fail(`${id}: rollout exited ${r.status}: ${r.stderr?.slice(-300)}`); continue; }

  // Newest run dir for this task.
  const runsDir = path.join(REPO, "evolution", "runs");
  const runDir = fs.readdirSync(runsDir)
    .filter((n) => n.startsWith(`${id}-mock-`))
    .sort()
    .map((n) => path.join(runsDir, n))
    .at(-1);
  for (const artifact of ["result.json", "final.md", "score.json"]) {
    if (!fs.existsSync(path.join(runDir, artifact))) fail(`${id}: missing ${artifact}`);
  }
  const score = JSON.parse(fs.readFileSync(path.join(runDir, "score.json"), "utf8"));
  for (const k of ["task", "variant", "verify_pass", "cost_usd", "num_turns", "duration_s", "is_error", "timeout", "session_id", "timestamp"]) {
    if (!(k in score)) fail(`${id}: score.json missing ${k}`);
  }
  if (score.verify_pass !== true) fail(`${id}: expected mock fix to verify_pass`);
  if (score.cost_usd !== 0) fail(`${id}: mock cost must be 0`);
}

const ledgerAfter = fs.existsSync(LEDGER)
  ? fs.readFileSync(LEDGER, "utf8").split("\n").filter(Boolean).length
  : 0;
if (ledgerAfter - ledgerBefore !== taskDirs.length) {
  fail(`ledger grew by ${ledgerAfter - ledgerBefore}, expected ${taskDirs.length}`);
}

const report = spawnSync(
  process.execPath,
  [path.join(REPO, "evolution", "bin", "report.mjs"), "--variant", "mock"],
  { encoding: "utf8" },
);
if (report.status !== 0) fail("report.mjs failed");

console.log(failures === 0
  ? `[dry] OK — ${taskDirs.length} tasks, zero API cost`
  : `[dry] ${failures} failure(s)`);
process.exit(failures === 0 ? 0 : 1);
