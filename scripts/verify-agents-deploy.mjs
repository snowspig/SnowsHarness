#!/usr/bin/env node
// Checks that every file deploy-agents would write matches its source by hash.
//
//   node scripts/verify-agents-deploy.mjs [--target codex,antigravity,grok,all] [--root <repo>]
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { agentsHome, desiredFiles, parseArgs, parseTargets, sha256, staleFiles } from "./deploy-agents.mjs";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export function verifyAgentsDeploy({ root = REPO, home = agentsHome(), targets = parseTargets() } = {}) {
  const { files } = desiredFiles(root, targets);
  const failures = [];
  for (const f of files.values()) {
    const dest = path.join(home, ...f.rel.split("/"));
    if (!fs.existsSync(dest)) failures.push({ file: dest, reason: "missing" });
    else if (sha256(fs.readFileSync(dest)) !== f.hash) failures.push({ file: dest, reason: `differs from ${f.source}` });
  }
  const stale = staleFiles(root, home, targets, files).map((s) => path.join(home, ...s.rel.split("/")));
  return { ok: failures.length === 0, checked: files.size, failures, stale };
}

function main() {
  try {
    const o = parseArgs(process.argv.slice(2), { "--target": "value", "--root": "value" });
    const targets = parseTargets(o.target);
    const r = verifyAgentsDeploy({ root: o.root ? path.resolve(o.root) : REPO, targets });
    for (const s of r.stale) console.log(`  warn stale ${s} (remove with --prune)`);
    for (const f of r.failures) console.error(`  FAIL ${f.file}: ${f.reason}`);
    if (!r.ok) {
      console.error(`[verify-agents] ${r.failures.length}/${r.checked} file(s) out of sync; run npm run deploy:agents`);
      process.exit(1);
    }
    console.log(`[verify-agents] OK: ${r.checked} file(s) match for ${targets.join(", ")}`);
  } catch (e) {
    console.error(`[verify-agents] FAIL: ${e.message}`);
    process.exit(1);
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) main();
