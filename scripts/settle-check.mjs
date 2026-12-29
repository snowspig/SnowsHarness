#!/usr/bin/env node
// Final review of a worktree's changes, intended for T3 Code's runOnSettle
// project action. T3 does not pass the output to the agent, so each result is
// also appended to <git-common-dir>/snows-harness/settle.jsonl.
//
//   node scripts/settle-check.mjs [--base <ref>] [--no-report] [--last]
// --last prints the most recent recorded result.
// Remove when T3 Code can run and surface a shared verification step itself.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { BUILTIN_GATES, MODES, childEnv, printResults, runGates } from "./verify-gates.mjs";
import { hooksStatus } from "./install-githooks.mjs";
import { git, scanCommits, scanWorkspace, secretGate } from "./secret-scan.mjs";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function tryGit(root, args) {
  try { return git(root, args, { env: childEnv() }).trim(); } catch { return null; }
}

// The commit this worktree branched from: --base, or the first default branch found.
export function resolveBase(root, base) {
  if (base) {
    const sha = tryGit(root, ["merge-base", "HEAD", base]);
    if (!sha) throw new Error(`cannot find a merge base with ${base}`);
    return { ref: base, sha };
  }
  const remoteHead = tryGit(root, ["symbolic-ref", "--short", "-q", "refs/remotes/origin/HEAD"]);
  // The remote default branch first: a stale local main would hide the very
  // commits this worktree is about to publish.
  const candidates = [remoteHead, "main", "master"].filter(Boolean);
  for (const ref of candidates) {
    const sha = tryGit(root, ["merge-base", "HEAD", ref]);
    if (sha) return { ref, sha };
  }
  return null;
}

export function reportPath(root) {
  const common = path.resolve(root, git(root, ["rev-parse", "--git-common-dir"], { env: childEnv() }).trim());
  return path.join(common, "snows-harness", "settle.jsonl");
}

export async function settleCheck({ root = REPO, base, registry = BUILTIN_GATES, report = true } = {}) {
  const env = childEnv();
  const since = resolveBase(root, base);
  const committed = since ? scanCommits(root, [`${since.sha}..HEAD`], env) : { findings: [], skipped: [] };
  const workspace = scanWorkspace(root, env);
  const findings = [...committed.findings, ...workspace.findings];
  const skipped = [...committed.skipped, ...workspace.skipped];
  const checks = {
    ...registry,
    secretScan: async () => secretGate(findings, skipped),
    githooks: async () => {
      const s = hooksStatus(root);
      return s.installed
        ? { ok: true, message: "git hooks are active" }
        : { ok: false, message: "git hooks are not active; run npm run hooks:install" };
    },
  };
  const names = ["secretScan", "githooks", ...MODES["pre-commit"].filter((n) => n !== "secretScan")];
  const { ok, results } = await runGates(names, checks);

  const dirty = git(root, ["status", "--porcelain"], { env }).split("\n").filter(Boolean).length;
  const entry = {
    timestamp: new Date().toISOString(),
    worktree: root,
    branch: tryGit(root, ["rev-parse", "--abbrev-ref", "HEAD"]),
    head: tryGit(root, ["rev-parse", "HEAD"]),
    base: since?.ref ?? null,
    commits: since ? Number(tryGit(root, ["rev-list", "--count", `${since.sha}..HEAD`]) ?? 0) : null,
    uncommitted: dirty,
    ok,
    results,
  };
  if (report) {
    const file = reportPath(root);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.appendFileSync(file, JSON.stringify(entry) + "\n");
  }
  return entry;
}

export function lastSettle(root = REPO) {
  const file = reportPath(root);
  if (!fs.existsSync(file)) return null;
  const lines = fs.readFileSync(file, "utf8").split("\n").filter(Boolean);
  // A torn line (crash mid-append) must not make --last unusable.
  for (let i = lines.length - 1; i >= 0; i -= 1) {
    try { return JSON.parse(lines[i]); } catch { /* try the next line up */ }
  }
  return null;
}

function printEntry(e) {
  console.log(`[settle] ${e.branch}@${e.head?.slice(0, 7)} in ${e.worktree} (${e.timestamp})`);
  if (e.base) console.log(`[settle] ${e.commits} commit(s) since ${e.base}`);
  printResults(e.results);
  if (e.uncommitted > 0) console.log(`[settle] warning: ${e.uncommitted} uncommitted change(s) remain in this worktree`);
  console.log(e.ok ? "[settle] passed" : "[settle] FAILED");
}

async function main() {
  const argv = process.argv.slice(2);
  if (argv.includes("--last")) {
    const e = lastSettle();
    if (!e) return console.log("[settle] no recorded result");
    printEntry(e);
    process.exit(e.ok ? 0 : 1);
  }
  const i = argv.indexOf("--base");
  if (i >= 0 && !argv[i + 1]) {
    console.error("usage: node scripts/settle-check.mjs [--base <ref>] [--no-report] [--last]");
    process.exit(2);
  }
  const report = !argv.includes("--no-report");
  const e = await settleCheck({ base: i >= 0 ? argv[i + 1] : undefined, report });
  printEntry(e);
  if (report) console.log(`[settle] recorded in ${reportPath(REPO)}`);
  process.exit(e.ok ? 0 : 1);
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  main().catch((e) => {
    console.error(`[settle] FAIL: ${e.message}`);
    process.exit(1);
  });
}
