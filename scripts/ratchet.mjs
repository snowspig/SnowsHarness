// scripts/ratchet.mjs
// Baseline ratchet: freeze the current count of unfinished-work markers per
// scope and block only NEW ones. Debt may shrink; it may not grow.
//
//   node scripts/ratchet.mjs [--update-baseline]
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const BASELINE_FILE = path.join(REPO, "scripts", "baselines.json");
const SCOPES = ["hooks", "evolution", "scripts"];
const MARKER = /\b(TODO|FIXME|HACK|XXX)\b/g;
const CODE_EXT = new Set([".js", ".mjs", ".cjs"]);

// A scope's directory: hooks/ and scripts/ live at the repo root;
// evolution's sources live in evolution/bin.
function scopeDir(repoRoot, scope) {
  return scope === "evolution"
    ? path.join(repoRoot, "evolution", "bin")
    : path.join(repoRoot, scope);
}

function walk(repoRoot, scope, hits) {
  const dir = scopeDir(repoRoot, scope);
  if (!fs.existsSync(dir)) return;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true, recursive: true })) {
    if (!entry.isFile()) continue;
    if (!CODE_EXT.has(path.extname(entry.name))) continue;
    const abs = path.join(entry.parentPath || entry.path, entry.name);
    const lines = fs.readFileSync(abs, "utf8").split(/\r?\n/);
    lines.forEach((line, i) => {
      MARKER.lastIndex = 0;
      const m = MARKER.exec(line);
      if (m) {
        hits.push({
          scope,
          file: path.relative(repoRoot, abs).split(path.sep).join("/"),
          line: i + 1,
          marker: m[1],
        });
      }
    });
  }
}

export function countMarkers(repoRoot = REPO) {
  const hits = [];
  const byScope = {};
  for (const scope of SCOPES) {
    const before = hits.length;
    walk(repoRoot, scope, hits);
    byScope[scope] = hits.length - before;
  }
  return { total: hits.length, byScope, hits };
}

export function checkRatchet(repoRoot = REPO, baseline = loadBaseline()) {
  const counts = countMarkers(repoRoot);
  const breaches = [];
  for (const scope of SCOPES) {
    const base = baseline[scope] ?? 0;
    if (counts.byScope[scope] > base) {
      breaches.push({ scope, count: counts.byScope[scope], baseline: base });
    }
  }
  const ok = breaches.length === 0;
  const message = ok
    ? `no new unfinished-work markers (${counts.total} total, within baseline)`
    : breaches.map((b) => `${b.scope}: ${b.count} > baseline ${b.baseline}`).join("; ");
  return { ok, message, counts, breaches };
}

export function loadBaseline() {
  try { return JSON.parse(fs.readFileSync(BASELINE_FILE, "utf8")); } catch { return {}; }
}

export function updateBaseline(repoRoot = REPO, baselineFile = BASELINE_FILE) {
  const counts = countMarkers(repoRoot);
  const baseline = { ...counts.byScope };
  fs.writeFileSync(baselineFile, JSON.stringify(baseline, null, 2) + "\n");
  return baseline;
}

function main() {
  if (process.argv.includes("--update-baseline")) {
    const b = updateBaseline();
    console.log("[ratchet] baseline updated:", JSON.stringify(b));
    return;
  }
  const r = checkRatchet();
  console.log(r.ok ? `[ratchet] ok — ${r.message}` : `[ratchet] FAIL — ${r.message}`);
  if (!r.ok) {
    for (const h of r.counts.hits) {
      console.error(`  ${h.file}:${h.line} ${h.marker}`);
    }
    process.exit(1);
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) main();
