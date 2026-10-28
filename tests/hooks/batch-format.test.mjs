import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { runHook, sessionId, REPO_ROOT } from "../helpers/run-hook.mjs";

const trackerFile = (sid) => path.join(os.tmpdir(), `claude-written-${sid}.json`);
const stopInput = (sid) => ({ session_id: sid });

// Injectable fake formatter so tests don't need real prettier installed.
const FAKE_FMT = path.join(REPO_ROOT, "tests", "fixtures", "fake-formatter.mjs");
const envFor = (proj) => ({
  SNOWS_PRETTIER_CMD: `node ${JSON.stringify(FAKE_FMT)}`,
  SNOWS_PROJECT_DIR: proj,
});

function makeProject(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "bf-proj-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  fs.writeFileSync(path.join(dir, ".prettierrc"), "{}");
  return dir;
}

test("formats only files inside the project that has a formatter config", (t) => {
  const proj = makeProject(t);
  const target = path.join(proj, "a.js");
  fs.writeFileSync(target, "const   a=1");
  const sid = sessionId();
  fs.writeFileSync(trackerFile(sid), JSON.stringify([target]));

  const r = runHook("hooks/batch-format.js", stopInput(sid), { env: envFor(proj) });
  assert.equal(r.exitCode, 0);
  assert.ok(fs.readFileSync(target, "utf8").includes("FORMATTED"), "formatter ran");
  assert.equal(fs.existsSync(trackerFile(sid)), false, "tracker cleared");
});

test("skips files outside the project", (t) => {
  const proj = makeProject(t);
  const outside = path.join(os.tmpdir(), `bf-outside-${sessionId()}.js`);
  fs.writeFileSync(outside, "keep me");
  t.after(() => fs.rmSync(outside, { force: true }));
  const sid = sessionId();
  fs.writeFileSync(trackerFile(sid), JSON.stringify([outside]));

  runHook("hooks/batch-format.js", stopInput(sid), { env: envFor(proj) });
  assert.equal(fs.readFileSync(outside, "utf8"), "keep me");
});

test("skips project without formatter config", (t) => {
  const proj = fs.mkdtempSync(path.join(os.tmpdir(), "bf-nocfg-"));
  t.after(() => fs.rmSync(proj, { recursive: true, force: true }));
  const target = path.join(proj, "a.js");
  fs.writeFileSync(target, "const   a=1");
  const sid = sessionId();
  fs.writeFileSync(trackerFile(sid), JSON.stringify([target]));

  runHook("hooks/batch-format.js", stopInput(sid), { env: envFor(proj) });
  assert.equal(fs.readFileSync(target, "utf8"), "const   a=1");
});
