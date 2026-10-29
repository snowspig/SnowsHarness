// tests/fixtures/mock-propose.mjs
// Mock proposer for --dry: edits a rule in the staging copy and writes a
// well-formed proposal.md. No API calls.
import fs from "node:fs";
import path from "node:path";

const argv = process.argv.slice(2);
const get = (flag) => { const i = argv.indexOf(flag); return i >= 0 ? argv[i + 1] : null; };
const staging = get("--staging");
if (!staging) { console.error("--staging required"); process.exit(1); }

const rule = path.join(staging, "rules", "common", "dry-marker.md");
fs.mkdirSync(path.dirname(rule), { recursive: true });
fs.writeFileSync(rule, "# Dry marker\n\nMock proposer edit.\n");
fs.writeFileSync(path.join(staging, "proposal.md"),
  "## Changes\n- rules/common/dry-marker.md: add marker rule\n\n" +
  "## Why\nthe mock always produces a valid proposal\n\n" +
  "## Generalization\nmock proposals generalize to every task equally, which is why this is only for dry runs\n");
console.log("[mock-propose] staged edit written");
