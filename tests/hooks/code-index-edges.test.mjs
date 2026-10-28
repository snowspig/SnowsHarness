import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import { REPO_ROOT } from "../helpers/run-hook.mjs";

const SAMPLE = [
  "function helper() {",
  "  return 1;",
  "}",
  "",
  "function main() {",
  "  return helper();",
  "}",
  "",
  "main();",
].join("\n");

function buildProject() {
  const proj = fs.mkdtempSync(path.join(os.tmpdir(), "ci-proj-"));
  fs.mkdirSync(path.join(proj, "src"));
  fs.writeFileSync(path.join(proj, "src", "sample.js"), SAMPLE);
  return proj;
}

test("edges get a real source symbol and callers resolve", () => {
  const proj = buildProject();
  try {
    execFileSync(process.execPath, [path.join(REPO_ROOT, "hooks", "code-index-init.js")], {
      input: "{}",
      env: { ...process.env, CLAUDE_PROJECT_DIR: proj },
      timeout: 30000,
    });

    const dbPath = path.join(proj, ".snows-index", "index.db");
    assert.ok(fs.existsSync(dbPath), "index db created");
    const db = new DatabaseSync(dbPath);
    const edges = db.prepare("SELECT source_name, target_name FROM edges").all();
    db.close();

    assert.ok(edges.length >= 2, `expected >=2 edges, got ${edges.length}`);
    const toMain = edges.filter((e) => e.target_name === "main").map((e) => e.source_name);
    const toHelper = edges.filter((e) => e.target_name === "helper").map((e) => e.source_name);
    assert.ok(
      toMain.includes("(module)"),
      `main called from module scope, got ${JSON.stringify(toMain)}`,
    );
    assert.ok(
      toHelper.includes("main"),
      `helper called from main, got ${JSON.stringify(toHelper)}`,
    );
  } finally {
    fs.rmSync(proj, { recursive: true, force: true });
  }
});
