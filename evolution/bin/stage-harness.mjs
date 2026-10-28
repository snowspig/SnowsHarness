#!/usr/bin/env node
// Stage a harness copy for candidate rollouts. Copies the four component
// dirs plus settings.json from src (default ~/.claude) into dest, skipping
// *.db and other runtime artifacts. M2's proposer will edit the copy.
//
//   node evolution/bin/stage-harness.mjs <dest-dir> [--from <src>]
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const COMPONENTS = ["hooks", "rules", "commands", "agents"];

function copyTree(src, dest) {
  fs.mkdirSync(dest, { recursive: true });
  for (const entry of fs.readdirSync(src, { withFileTypes: true })) {
    const s = path.join(src, entry.name);
    const d = path.join(dest, entry.name);
    if (entry.isDirectory()) copyTree(s, d);
    else if (entry.isFile() && !entry.name.endsWith(".db")) fs.copyFileSync(s, d);
  }
}

export function stageHarness(src, dest) {
  for (const comp of COMPONENTS) {
    const s = path.join(src, comp);
    if (fs.existsSync(s)) copyTree(s, path.join(dest, comp));
  }
  const settings = path.join(src, "settings.json");
  if (fs.existsSync(settings)) fs.copyFileSync(settings, path.join(dest, "settings.json"));
}

function main() {
  const argv = process.argv.slice(2);
  const dest = argv[0];
  const fromIdx = argv.indexOf("--from");
  const src = fromIdx >= 0 ? argv[fromIdx + 1] : path.join(os.homedir(), ".claude");
  if (!dest) {
    console.error("Usage: node stage-harness.mjs <dest-dir> [--from <src>]");
    process.exit(1);
  }
  stageHarness(src, dest);
  console.log(`[stage] ${src} -> ${dest}`);
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) main();
