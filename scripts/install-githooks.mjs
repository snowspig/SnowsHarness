#!/usr/bin/env node
// Points this repository's core.hooksPath at githooks/. The path is relative,
// so every worktree uses the hooks checked out in that worktree.
//
//   node scripts/install-githooks.mjs [--uninstall] [--check] [--force] [--root <repo>]
// Remove when the gates run on the server instead.
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { childEnv } from "./verify-gates.mjs";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const HOOKS_PATH = "githooks";
export const HOOKS = ["pre-commit", "pre-push"];

function git(root, ...args) {
  return spawnSync("git", ["-C", root, ...args], { encoding: "utf8", env: childEnv() });
}

function mustGit(root, ...args) {
  const r = git(root, ...args);
  if (r.status !== 0) throw new Error(`git ${args.join(" ")} failed: ${(r.stderr ?? "").trim()}`);
  return r.stdout.trim();
}

// "githooks", "./githooks" and the absolute path all point at the same place.
function sameHooksPath(current, root) {
  if (!current) return false;
  const a = path.resolve(root, current);
  const b = path.resolve(root, HOOKS_PATH);
  return process.platform === "win32" ? a.toLowerCase() === b.toLowerCase() : a === b;
}

// A forced install over a foreign hooksPath must be reversible: the previous
// value is saved here and restored by uninstall.
function savedHooksPath(root) {
  const common = path.resolve(root, mustGit(root, "rev-parse", "--git-common-dir"));
  return path.join(common, "snows-harness", "previous-hooks-path");
}

export function hooksStatus(root = REPO) {
  const r = git(root, "config", "--get", "core.hooksPath");
  const current = r.status === 0 ? r.stdout.trim() : null;
  const missing = HOOKS.filter((h) => !fs.existsSync(path.join(root, HOOKS_PATH, h)));
  return { current, missing, installed: sameHooksPath(current, root) && missing.length === 0 };
}

function legacyHooks(root) {
  const common = path.resolve(root, mustGit(root, "rev-parse", "--git-common-dir"));
  const dir = path.join(common, "hooks");
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir).filter((f) => !f.endsWith(".sample"));
}

export function installHooks(root = REPO, { force = false } = {}) {
  const status = hooksStatus(root);
  if (status.missing.length > 0) throw new Error(`missing hook file(s): ${status.missing.join(", ")}`);
  const ours = sameHooksPath(status.current, root);
  const replacing = !!status.current && !ours;
  const legacy = status.current ? [] : legacyHooks(root);
  if (!force && (replacing || legacy.length > 0)) {
    if (replacing) throw new Error(`core.hooksPath is already ${status.current}; rerun with --force to replace it`);
    throw new Error(`existing git hooks would be disabled: ${legacy.join(", ")}; rerun with --force to continue`);
  }
  for (const h of HOOKS) fs.chmodSync(path.join(root, HOOKS_PATH, h), 0o755);
  if (ours) return "up to date";
  const notes = [];
  if (replacing) {
    const file = savedHooksPath(root);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, status.current);
    notes.push(`previous value "${status.current}" saved; hooks:uninstall restores it`);
  }
  if (legacy.length > 0) notes.push(`bypassed legacy hooks: ${legacy.join(", ")}`);
  mustGit(root, "config", "--local", "core.hooksPath", HOOKS_PATH);
  return `installed core.hooksPath=${HOOKS_PATH}${notes.length ? ` (${notes.join("; ")})` : ""}`;
}

export function uninstallHooks(root = REPO) {
  const { current } = hooksStatus(root);
  if (!sameHooksPath(current, root)) return "not installed";
  const file = savedHooksPath(root);
  if (fs.existsSync(file)) {
    const previous = fs.readFileSync(file, "utf8").trim();
    fs.rmSync(file, { force: true });
    mustGit(root, "config", "--local", "core.hooksPath", previous);
    return `uninstalled; restored previous core.hooksPath=${previous}`;
  }
  mustGit(root, "config", "--local", "--unset", "core.hooksPath");
  return "uninstalled";
}

function main() {
  const argv = process.argv.slice(2);
  const i = argv.indexOf("--root");
  if (i >= 0 && !argv[i + 1]) {
    console.error("usage: node scripts/install-githooks.mjs [--root <repo>] [--force] [--uninstall] [--check]");
    process.exit(2);
  }
  const root = i >= 0 ? path.resolve(argv[i + 1]) : REPO;
  try {
    if (argv.includes("--check")) {
      const s = hooksStatus(root);
      console.log(`[githooks] ${s.installed ? "installed" : "not installed"}`);
      process.exit(s.installed ? 0 : 1);
    }
    const msg = argv.includes("--uninstall") ? uninstallHooks(root) : installHooks(root, { force: argv.includes("--force") });
    console.log(`[githooks] ${msg}`);
  } catch (e) {
    console.error(`[githooks] FAIL: ${e.message}`);
    process.exit(1);
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) main();
