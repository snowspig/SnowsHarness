// tests/fixtures/mock-claude.mjs
// Fake claude CLI for DryRun: never touches the network. When MOCK_FIX is
// set, simulates a model that solved the task by checking out the fix
// commit's tree into the worktree. Then emits a valid result JSON like the
// real CLI's --output-format json.
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { parseTaskYaml } from "../../evolution/bin/task-yaml.mjs";

const cwd = process.cwd();
if (process.env.MOCK_FIX && process.env.MOCK_TASK_DIR) {
  const task = parseTaskYaml(
    fs.readFileSync(path.join(process.env.MOCK_TASK_DIR, "task.yaml"), "utf8"),
  );
  // The mock "model" applies the fix commit wholesale — deterministic,
  // honest, zero cleverness. This restores the acceptance tests too, which
  // the verify-time overlay then rewrites with identical content.
  execFileSync("git", ["-C", cwd, "checkout", task.fix_commit, "--", "."], {
    encoding: "utf8",
  });
}
const result = {
  type: "result",
  subtype: "success",
  is_error: false,
  result: "mock rollout complete",
  total_cost_usd: 0,
  num_turns: 1,
  duration_ms: 10,
  session_id: "mock-" + Date.now(),
};
console.log(JSON.stringify(result));
