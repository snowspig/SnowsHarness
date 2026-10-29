// tests/fixtures/mock-judge.mjs
// Mock judge for --dry: always picks B with a fixed reason. No API calls.
// The orchestrator maps the anonymized label back to a variant.
import fs from "node:fs";
import path from "node:path";

const argv = process.argv.slice(2);
const get = (flag) => { const i = argv.indexOf(flag); return i >= 0 ? argv[i + 1] : null; };
const out = get("--out");
if (!out) { console.error("--out required"); process.exit(1); }
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, JSON.stringify(
  { pick: "B", scores: { A: 2, B: 4 }, reasons: "mock judge prefers B" }, null, 2,
));
console.log("[mock-judge] pick=B");
