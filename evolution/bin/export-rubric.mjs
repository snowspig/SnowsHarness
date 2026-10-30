#!/usr/bin/env node
// Export the shared evaluation rubric for the router's council judge.
//
//   node evolution/bin/export-rubric.mjs            # JSON payload for PUT /admin/council
//   node evolution/bin/export-rubric.mjs --markdown # human-readable
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const EVO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const RUBRIC_FILE = path.join(EVO, "rubric.md");

export function loadRubric(file = RUBRIC_FILE) {
  return fs.readFileSync(file, "utf8").trim();
}

export function buildRubricPayload(file = RUBRIC_FILE) {
  return JSON.stringify({ judgment_rubric: loadRubric(file) }, null, 2);
}

function main() {
  if (process.argv.includes("--markdown")) {
    console.log(loadRubric());
    return;
  }
  console.log(buildRubricPayload());
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) main();
