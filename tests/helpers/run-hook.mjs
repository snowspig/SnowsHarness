// Spawn a hook with stdin JSON; returns { exitCode, stdout, stderr }.
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import path from "node:path";

export const REPO_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
);

export function runHook(hookRelPath, stdinPayload, { env = {}, timeoutMs = 15000 } = {}) {
  const result = spawnSync(process.execPath, [path.join(REPO_ROOT, hookRelPath)], {
    input: typeof stdinPayload === "string" ? stdinPayload : JSON.stringify(stdinPayload),
    encoding: "utf8",
    env: { ...process.env, ...env },
    timeout: timeoutMs,
  });
  return { exitCode: result.status, stdout: result.stdout ?? "", stderr: result.stderr ?? "" };
}

// Session ids must be filesystem-safe; hooks derive tmp file names from them.
export function sessionId() {
  return `t-${Date.now()}-${Math.floor(Math.random() * 1e6)}`;
}
