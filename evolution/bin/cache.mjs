// evolution/bin/cache.mjs
// Fingerprint cache for base probes. A base probe is reusable when the
// harness content and the task identity are unchanged — the expensive part
// (a full headless session) then costs nothing.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

const HARNESS_PARTS = ["rules", "agents", "commands", "hooks"];
const HARNESS_FILES = ["settings.template.json"];

// Content hash of the harness as it would be deployed: component dirs plus
// the settings template. Order-independent (sorted).
export function hashHarness(repoRoot) {
  const hash = crypto.createHash("sha256");
  const entries = [];
  for (const part of HARNESS_PARTS) {
    const dir = path.join(repoRoot, part);
    if (!fs.existsSync(dir)) continue;
    for (const rel of listFiles(dir)) entries.push(`${part}/${rel}`);
  }
  for (const f of HARNESS_FILES) {
    if (fs.existsSync(path.join(repoRoot, f))) entries.push(f);
  }
  entries.sort();
  for (const rel of entries) {
    hash.update(rel);
    hash.update(fs.readFileSync(path.join(repoRoot, rel)));
  }
  return hash.digest("hex").slice(0, 32);
}

function listFiles(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true, recursive: true })) {
    if (!entry.isFile()) continue;
    const abs = path.join(entry.parentPath || entry.path, entry.name);
    out.push(path.relative(dir, abs).split(path.sep).join("/"));
  }
  return out;
}

export function makeKey(harnessHash, task) {
  return crypto.createHash("sha256")
    .update([harnessHash, task.id, task.fix_commit, task.verify_cmd].join("|"))
    .digest("hex")
    .slice(0, 32);
}

export function readCache(file, key) {
  try {
    const data = JSON.parse(fs.readFileSync(file, "utf8"));
    return data[key];
  } catch {
    return undefined;
  }
}

export function writeCache(file, key, score) {
  let data = {};
  try { data = JSON.parse(fs.readFileSync(file, "utf8")); } catch { /* fresh */ }
  data[key] = score;
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(data, null, 2) + "\n");
}
