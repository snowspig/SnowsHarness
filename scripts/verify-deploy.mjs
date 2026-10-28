#!/usr/bin/env node
// Asserts the deployed ~/.claude matches the repo:
//   1. every template hook command exists in live settings.json
//      (compared in home-expanded form)
//   2. every hook FILE present in both repo and deploy hash-matches
//   3. repo hook files missing from the deploy = stale deploy (FAIL)
//   4. deployed hook files with no repo counterpart = orphans (WARN)
// Exit 1 on any hard failure. Run after deploy; /harness-check calls this too.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const CLAUDE_DIR = path.join(os.homedir(), ".claude");
const HOME = os.homedir().replace(/\\/g, "/");

let failures = 0;
const fail = (msg) => { console.error(`  FAIL ${msg}`); failures++; };
const warn = (msg) => console.warn(`  WARN ${msg}`);

// Expand ~ the same way merge-settings.mjs does.
const expand = (s) => (typeof s === "string" ? s.split("~/").join(HOME + "/") : s);

// 1. Template hook commands must exist in live settings.
const live = JSON.parse(fs.readFileSync(path.join(CLAUDE_DIR, "settings.json"), "utf8"));
const template = JSON.parse(fs.readFileSync(path.join(REPO, "settings.template.json"), "utf8"));

const liveCommands = new Set();
for (const entries of Object.values(live.hooks ?? {})) {
  for (const e of entries) {
    for (const h of e.hooks ?? []) liveCommands.add(expand(h.command));
  }
}

for (const [event, entries] of Object.entries(template.hooks ?? {})) {
  for (const entry of entries) {
    for (const h of entry.hooks ?? []) {
      const cmd = expand(h.command);
      if (!liveCommands.has(cmd)) fail(`${event}: missing hook command: ${cmd}`);
    }
  }
}

// 2-4. Full-tree comparison of hooks directories by relative path.
const sha256 = (file) =>
  crypto.createHash("sha256").update(fs.readFileSync(file)).digest("hex");

function listFiles(root) {
  const out = new Map(); // relPath (forward slashes) -> absPath
  if (!fs.existsSync(root)) return out;
  for (const entry of fs.readdirSync(root, { recursive: true, withFileTypes: true })) {
    if (!entry.isFile() || !entry.name.endsWith(".js")) continue;
    const abs = path.join(entry.parentPath || entry.path, entry.name);
    out.set(path.relative(root, abs).split(path.sep).join("/"), abs);
  }
  return out;
}

const repoFiles = listFiles(path.join(REPO, "hooks"));
const deployedFiles = listFiles(path.join(CLAUDE_DIR, "hooks"));

for (const [rel, repoAbs] of repoFiles) {
  const deployedAbs = deployedFiles.get(rel);
  if (!deployedAbs) {
    fail(`repo hook not deployed: ${rel}`);
  } else if (sha256(repoAbs) !== sha256(deployedAbs)) {
    fail(`stale deploy (hash differs): ${rel}`);
  }
}
for (const [rel] of deployedFiles) {
  if (!repoFiles.has(rel)) warn(`orphan (not in repo): ${rel}`);
}

console.log(
  failures === 0
    ? "[verify-deploy] OK — deployed matches repo"
    : `[verify-deploy] ${failures} failure(s) — redeploy with deploy.ps1 -Force`,
);
process.exit(failures === 0 ? 0 : 1);
