#!/usr/bin/env node
// Single gate registry. Every quality check in the harness runs through here
// so "what must pass before X" has exactly one answer.
//
//   node scripts/verify-gates.mjs --mode <pre-commit|pre-evolve|release>
//                                   [--rules-dir <dir>] [--update-baseline]
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { checkBudgets } from "./verify-doc-budgets.mjs";
import { buildAgentsMd } from "./build-agents-md.mjs";
import { checkRatchet, updateBaseline } from "./ratchet.mjs";
import { scanStaged, secretGate } from "./secret-scan.mjs";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export const MODES = {
  "pre-commit": ["secretScan", "docBudgets", "ratchet", "portableRules", "hookTests"],
  "pre-evolve": ["candidateRulesBudget", "ratchet"],
  "release": ["secretScan", "docBudgets", "ratchet", "portableRules", "hookTests", "verifyDeploy"],
};

// Git exports these to hooks. Tests create their own temporary repos, and an
// inherited GIT_INDEX_FILE or GIT_DIR would point them at the real repository.
const REPO_GIT_VARS = new Set([
  "GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_COMMON_DIR", "GIT_PREFIX",
  "GIT_OBJECT_DIRECTORY", "GIT_ALTERNATE_OBJECT_DIRECTORIES", "GIT_QUARANTINE_PATH",
  "GIT_NAMESPACE", "GIT_IMPLICIT_WORK_TREE", "GIT_GRAFT_FILE", "GIT_SHALLOW_FILE",
  "GIT_INTERNAL_SUPER_PREFIX", "GIT_CEILING_DIRECTORIES", "GIT_REFERENCE_BACKEND",
]);

// `git -c key=value commit` leaks config to the hook through these.
const LEAKED_GIT_CONFIG = /^GIT_(CONFIG_(PARAMETERS|COUNT|KEY_\d+|VALUE_\d+)|AUTHOR_\w+|COMMITTER_\w+)$/;

export function childEnv(env = process.env) {
  return Object.fromEntries(Object.entries(env).filter(([k]) => {
    const key = k.toUpperCase();
    return !REPO_GIT_VARS.has(key) && !LEAKED_GIT_CONFIG.test(key);
  }));
}

export function testFailureDetails(stdout = "", stderr = "", error) {
  const at = stdout.indexOf("failing tests:");
  const body = at >= 0 ? stdout.slice(at) : stdout.slice(-6000);
  return [error?.message, body.trim(), stderr.trim()].filter(Boolean).join("\n").slice(0, 12000);
}

// node is spawned WITHOUT a shell: process.execPath contains spaces on
// Windows ("C:\Program Files\...") and cmd.exe cannot find an unquoted
// path. Node's test runner expands the glob pattern itself.
const run = (cmd, args, opts = {}) =>
  spawnSync(cmd, args, {
    encoding: "utf8",
    cwd: opts.cwd ?? REPO,
    timeout: opts.timeout ?? 600000,
    maxBuffer: 64 * 1024 * 1024,
    env: childEnv(),
    shell: false,
  });

export const BUILTIN_GATES = {
  secretScan: async () => {
    const { findings, skipped } = scanStaged(REPO);
    return secretGate(findings, skipped);
  },
  portableRules: async () => {
    const { bytes } = buildAgentsMd({ root: REPO });
    return { ok: true, message: `portable AGENTS.md builds (${bytes} bytes)` };
  },
  hookTests: async () => {
    const r = run(process.execPath, ["--test", "--test-reporter=spec", "tests/**/*.test.mjs"]);
    if (r.status === 0) return { ok: true, message: "npm test passed" };
    return { ok: false, message: "npm test failed", details: testFailureDetails(r.stdout ?? "", r.stderr ?? "", r.error) };
  },
  docBudgets: async (ctx) => {
    const rulesDir = ctx.rulesDir ?? path.join(REPO, "rules");
    const { total, failures } = checkBudgets(rulesDir);
    return {
      ok: failures.length === 0,
      message: failures.length === 0
        ? `rules within budget (${total} chars)`
        : failures.map((f) => `${f.file}: ${f.reason}`).join("; "),
    };
  },
  candidateRulesBudget: async (ctx) => {
    if (!ctx.rulesDir) {
      return { ok: false, message: "candidateRulesBudget requires --rules-dir" };
    }
    const { total, failures } = checkBudgets(ctx.rulesDir);
    return {
      ok: failures.length === 0,
      message: failures.length === 0
        ? `candidate rules within budget (${total} chars)`
        : failures.map((f) => `${f.file}: ${f.reason}`).join("; "),
    };
  },
  ratchet: async () => {
    const r = checkRatchet();
    return { ok: r.ok, message: r.message };
  },
  verifyDeploy: async () => {
    const r = run(process.execPath, [path.join(REPO, "scripts", "verify-deploy.mjs")]);
    return {
      ok: r.status === 0,
      message: r.status === 0 ? "deployed matches repo" : "deployed state drifted",
    };
  },
};

export function resolveGates(mode, registry = BUILTIN_GATES) {
  const names = MODES[mode];
  if (!names) {
    throw new Error(`unknown mode: ${mode} (expected ${Object.keys(MODES).join("|")})`);
  }
  for (const n of names) {
    if (typeof registry[n] !== "function") throw new Error(`unknown gate: ${n}`);
  }
  return names.map((n) => ({ name: n, run: registry[n] }));
}

export async function runGates(names, registry = BUILTIN_GATES, ctx = {}) {
  const results = [];
  for (const name of names) {
    const g = registry[name];
    if (typeof g !== "function") throw new Error(`unknown gate: ${name}`);
    let res;
    try {
      res = await g(ctx);
    } catch (e) {
      res = { ok: false, message: `gate threw: ${e.message}` };
    }
    results.push({
      name,
      ok: res.ok !== false,
      message: res.message ?? "",
      ...(res.details ? { details: res.details } : {}),
    });
  }
  return { ok: results.every((r) => r.ok), results };
}

export function printResults(results, log = console.log) {
  for (const res of results) {
    log(`  ${res.ok ? "ok  " : "FAIL"} ${res.name.padEnd(22)} ${res.message}`);
    if (!res.ok && res.details) log(res.details.replace(/^/gm, "    "));
  }
}

async function main() {
  const argv = process.argv.slice(2);
  const get = (flag) => { const i = argv.indexOf(flag); return i >= 0 ? argv[i + 1] : null; };
  if (argv.includes("--update-baseline")) {
    console.log("[ratchet] baseline updated:", JSON.stringify(updateBaseline()));
    return;
  }
  const mode = get("--mode");
  if (!mode) {
    console.error("Usage: node verify-gates.mjs --mode <" + Object.keys(MODES).join("|") + "> [--rules-dir <dir>]");
    process.exit(2);
  }
  const ctx = { rulesDir: get("--rules-dir") };
  const names = resolveGates(mode).map((g) => g.name);
  const r = await runGates(names, BUILTIN_GATES, ctx);
  printResults(r.results);
  console.log(r.ok ? `[gates] ${mode} passed` : `[gates] ${mode} failed`);
  process.exit(r.ok ? 0 : 1);
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) await main();
