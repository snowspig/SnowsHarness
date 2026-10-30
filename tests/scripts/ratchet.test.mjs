import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { countMarkers, checkRatchet, updateBaseline } from "../../scripts/ratchet.mjs";

function srcDir(t, files) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "ratchet-"));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const [rel, content] of Object.entries(files)) {
    const p = path.join(dir, rel);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, content);
  }
  return dir;
}

test("countMarkers finds TODO/FIXME/HACK/XXX with word boundaries", (t) => {
  const dir = srcDir(t, {
    "hooks/a.js": "// TODO: fix\nconst x = 1;\n",
    "scripts/b.js": "// FIXME later\n// HACK me\n",
    "hooks/c.js": "// TODOS are not markers\n// myTODOis not\n// hack lowercase is not a marker\n",
  });
  const counts = countMarkers(dir);
  assert.equal(counts.total, 3);
  assert.equal(counts.byScope.hooks, 1);
  assert.equal(counts.byScope.scripts, 2);
});

test("countMarkers records where each marker is", (t) => {
  const dir = srcDir(t, { "hooks/a.js": "// TODO: one\n// TODO: two\n" });
  const counts = countMarkers(dir);
  assert.equal(counts.total, 2);
  assert.equal(counts.hits[0].line, 1);
  assert.match(counts.hits[0].file, /a\.js$/);
});

test("checkRatchet fails when a scope exceeds its baseline", (t) => {
  const dir = srcDir(t, { "hooks/x.js": "// TODO new\n" });
  const r = checkRatchet(dir, { hooks: 0 });
  assert.equal(r.ok, false);
  assert.match(r.message, /hooks/);
});

test("checkRatchet passes at or below baseline and allows reduction", (t) => {
  const dir = srcDir(t, { "hooks/x.js": "// TODO existing\n" });
  assert.equal(checkRatchet(dir, { hooks: 1 }).ok, true);
  assert.equal(checkRatchet(dir, { hooks: 5 }).ok, true);
});

test("updateBaseline writes current counts to the given file", (t) => {
  const dir = srcDir(t, { "hooks/x.js": "// TODO a\n// FIXME b\n" });
  const out = path.join(dir, "baseline.json");
  const base = updateBaseline(dir, out);
  assert.equal(base.hooks, 2);
  assert.deepEqual(JSON.parse(fs.readFileSync(out, "utf8")).hooks, 2);
});
