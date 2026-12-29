#!/usr/bin/env node
// Logic behind githooks/pre-commit and githooks/pre-push. Every agent commits
// through git, so these checks apply to all of them the same way.
//
//   node scripts/git-hook.mjs pre-commit
//   node scripts/git-hook.mjs pre-push <remote> <url>   (ref updates on stdin)
// Remove when server-side branch protection runs the same checks.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { MODES, BUILTIN_GATES, runGates, printResults, childEnv } from "./verify-gates.mjs";
import { git, scanCommits, secretGate } from "./secret-scan.mjs";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const isZero = (sha) => /^0+$/.test(sha);

// rev-list arguments for the commits each pushed ref would publish. The scan
// is scoped to the pushed remote: with a bare --remotes, a commit that is
// already on any OTHER remote would be skipped unscanned.
export function pushRanges(stdin, remote) {
  if (!remote) throw new Error("pre-push requires the remote name");
  const ranges = [];
  for (const line of stdin.split(/\r?\n/)) {
    const parts = line.trim().split(/\s+/);
    if (parts.length !== 4) continue;
    const [, localSha, remoteRef, remoteSha] = parts;
    if (isZero(localSha)) continue; // ref deletion
    const args = isZero(remoteSha) ? [localSha, "--not", `--remotes=${remote}`] : [localSha, "--not", remoteSha];
    ranges.push({ localSha, remoteRef, args });
  }
  return ranges;
}

async function preCommit() {
  const unstaged = git(REPO, ["diff", "--name-only"]).split("\n").filter(Boolean);
  if (unstaged.length > 0) {
    console.log(`[pre-commit] note: ${unstaged.length} unstaged file(s); tests and budgets use the working tree`);
  }
  const r = await runGates(MODES["pre-commit"]);
  printResults(r.results);
  console.log(r.ok ? "[pre-commit] passed" : "[pre-commit] blocked: fix the failures above before committing");
  return r.ok;
}

export async function prePush(stdin, { root = REPO, registry = BUILTIN_GATES, remote } = {}) {
  if (!remote) throw new Error("pre-push requires the remote name");
  const env = childEnv();
  const ranges = pushRanges(stdin, remote);
  if (ranges.length === 0) return true;
  const findings = [];
  const skipped = [];
  const collect = (r) => {
    findings.push(...r.findings);
    skipped.push(...r.skipped);
  };
  for (const { args, localSha } of ranges) {
    try {
      collect(scanCommits(root, args, env));
    } catch {
      // The remote tip may not exist locally (after a forced update elsewhere).
      collect(scanCommits(root, [localSha, "--not", `--remotes=${remote}`], env));
    }
  }
  const head = git(root, ["rev-parse", "HEAD"], { env }).trim();
  const checks = { ...registry, secretScan: async () => secretGate(findings, skipped) };
  // Working-tree gates only describe the push when the pushed tip is checked out.
  const pushesHead = ranges.some((x) => git(root, ["rev-parse", `${x.localSha}^{commit}`], { env }).trim() === head);
  const names = pushesHead
    ? ["secretScan", ...MODES["pre-commit"].filter((n) => n !== "secretScan")]
    : ["secretScan"];
  const r = await runGates(names, checks);
  printResults(r.results);
  console.log(r.ok ? "[pre-push] passed" : "[pre-push] blocked: fix the failures above before pushing");
  return r.ok;
}

async function main() {
  const [hook, remote] = process.argv.slice(2);
  let ok;
  if (hook === "pre-commit") ok = await preCommit();
  else if (hook === "pre-push") ok = await prePush(fs.readFileSync(0, "utf8"), { remote });
  else {
    console.error("Usage: node scripts/git-hook.mjs <pre-commit|pre-push> [remote] [url]");
    process.exit(2);
  }
  process.exit(ok ? 0 : 1);
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  main().catch((e) => {
    console.error(`[git-hook] FAIL: ${e.message}`);
    process.exit(1);
  });
}
