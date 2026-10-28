import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { stageHarness } from "../../evolution/bin/stage-harness.mjs";

function makeFakeHome(t) {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), "stage-home-"));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  for (const d of ["hooks", "rules", "commands", "agents"]) {
    fs.mkdirSync(path.join(home, d), { recursive: true });
  }
  fs.writeFileSync(path.join(home, "hooks", "a.js"), "console.log(1)");
  fs.mkdirSync(path.join(home, "hooks", "code-index"), { recursive: true });
  fs.writeFileSync(path.join(home, "hooks", "code-index", "database.js"), "x");
  fs.writeFileSync(path.join(home, "hooks", "big.db"), "SQLITE"); // must be excluded
  fs.writeFileSync(path.join(home, "rules", "r.md"), "# r");
  fs.writeFileSync(path.join(home, "settings.json"), '{"env":{"K":"V"}}');
  fs.writeFileSync(path.join(home, "unrelated.txt"), "no");
  return home;
}

test("stageHarness copies components + settings, excludes db and extras", (t) => {
  const home = makeFakeHome(t);
  const dest = path.join(os.tmpdir(), `stage-dest-${Date.now()}`);
  t.after(() => fs.rmSync(dest, { recursive: true, force: true }));

  stageHarness(home, dest);

  assert.equal(fs.readFileSync(path.join(dest, "hooks", "a.js"), "utf8"), "console.log(1)");
  assert.equal(fs.existsSync(path.join(dest, "hooks", "code-index", "database.js")), true);
  assert.equal(fs.existsSync(path.join(dest, "hooks", "big.db")), false, ".db excluded");
  assert.equal(fs.existsSync(path.join(dest, "rules", "r.md")), true);
  assert.equal(fs.readFileSync(path.join(dest, "settings.json"), "utf8"), '{"env":{"K":"V"}}');
  assert.equal(fs.existsSync(path.join(dest, "unrelated.txt")), false, "root extras not copied");
});
