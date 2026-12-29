import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const script = (name) => fileURLToPath(new URL(`../../scripts/${name}`, import.meta.url));
const read = (p) => fs.readFileSync(p, "utf8");
const write = (p, s) => { fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, s); };

function setup(t) {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "deploy-agents-"));
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
  const root = path.join(tmp, "repo");
  const home = path.join(tmp, "home");
  fs.mkdirSync(home);
  write(path.join(root, "portable/manifest.json"), JSON.stringify({ include: ["common/*.md"] }));
  write(path.join(root, "rules/common/a.md"), "# Rule A\n");
  for (const s of ["alpha", "beta"]) {
    write(path.join(root, `skills/${s}/SKILL.md`), `---\nname: ${s}\ndescription: ${s} skill\n---\nbody\n`);
  }
  const run = (name, args) => spawnSync(process.execPath, [script(name), "--root", root, ...args], {
    encoding: "utf8",
    env: { ...process.env, SNOWS_AGENTS_HOME: home, CODEX_HOME: "" },
  });
  return {
    root, home,
    at: (rel) => path.join(home, rel),
    deploy: (...args) => run("deploy-agents.mjs", args),
    verify: (...args) => run("verify-agents-deploy.mjs", args),
  };
}

test("dry-run writes nothing", (t) => {
  const { root, home, deploy } = setup(t);
  const r = deploy("--dry-run");
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /would create/);
  assert.deepEqual(fs.readdirSync(home), []);
  assert.equal(fs.existsSync(path.join(root, "dist")), false);
});

test("force writes the verified paths", (t) => {
  const { root, at, deploy, verify } = setup(t);
  const r = deploy("--force");
  assert.equal(r.status, 0, r.stderr);
  const agents = read(path.join(root, "dist/AGENTS.md"));
  assert.equal(read(at(".codex/AGENTS.md")), agents);
  assert.equal(read(at(".gemini/AGENTS.md")), agents);
  const skill = read(path.join(root, "skills/alpha/SKILL.md"));
  assert.equal(read(at(".agents/skills/alpha/SKILL.md")), skill);
  assert.equal(read(at(".gemini/config/skills/alpha/SKILL.md")), skill);
  assert.equal(fs.existsSync(at(".claude")), false);
  const plugin = ".cursor/plugins/local/snows-harness";
  const pluginManifest = JSON.parse(read(at(`${plugin}/.cursor-plugin/plugin.json`)));
  assert.equal(pluginManifest.name, "snows-harness");
  assert.deepEqual(pluginManifest.rules, ["rules/snows-harness.mdc"]);
  assert.equal(
    read(at(`${plugin}/rules/snows-harness.mdc`)),
    `---\ndescription: SnowsHarness portable rules\nalwaysApply: true\n---\n\n${agents}`,
  );
  const manifest = JSON.parse(read(at(".snows-harness/agents-manifest.json")));
  assert.deepEqual(manifest.files[".agents/skills/alpha/SKILL.md"].targets, ["codex", "grok"]);
  assert.deepEqual(manifest.files[`${plugin}/.cursor-plugin/plugin.json`].targets, ["grok"]);
  assert.equal(verify().status, 0);
});

test("--target limits the deploy", (t) => {
  const { at, deploy, verify } = setup(t);
  assert.equal(deploy("--force", "--target", "codex").status, 0);
  assert.ok(fs.existsSync(at(".codex/AGENTS.md")));
  assert.equal(fs.existsSync(at(".gemini")), false);
  assert.equal(fs.existsSync(at(".cursor")), false);
  assert.equal(verify("--target", "codex").status, 0);
  assert.notEqual(verify("--target", "antigravity").status, 0);
  assert.notEqual(deploy("--force", "--target", "claude").status, 0);
});

test("conflicts are backed up before being replaced", (t) => {
  const { root, at, deploy, verify } = setup(t);
  write(at(".codex/AGENTS.md"), "user rules\n");
  const r = deploy("--force");
  assert.equal(r.status, 0, r.stderr);
  const backups = fs.readdirSync(at(".codex")).filter((f) => f.startsWith("AGENTS.md.bak-"));
  assert.equal(backups.length, 1);
  assert.equal(read(at(`.codex/${backups[0]}`)), "user rules\n");
  assert.equal(read(at(".codex/AGENTS.md")), read(path.join(root, "dist/AGENTS.md")));

  write(at(".gemini/AGENTS.md"), "edited later\n");
  assert.notEqual(verify().status, 0);
  const again = deploy("--force");
  assert.match(again.stdout, /modified since last deploy/);
  assert.equal(fs.readdirSync(at(".gemini")).filter((f) => f.startsWith("AGENTS.md.bak-")).length, 1);
});

test("owned unchanged files update without a backup", (t) => {
  const { root, at, deploy, verify } = setup(t);
  deploy("--force");
  write(path.join(root, "rules/common/a.md"), "# Rule B\n");
  const r = deploy("--force");
  assert.equal(r.status, 0, r.stderr);
  assert.match(read(at(".codex/AGENTS.md")), /# Rule B/);
  assert.deepEqual(fs.readdirSync(at(".codex")), ["AGENTS.md"]);
  assert.equal(verify().status, 0);
});

test("a second run is idempotent", (t) => {
  const { at, deploy } = setup(t);
  deploy("--force");
  const manifest = at(".snows-harness/agents-manifest.json");
  const before = read(manifest);
  const mtime = fs.statSync(at(".codex/AGENTS.md")).mtimeMs;
  const r = deploy("--force");
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /up to date/);
  assert.equal(read(manifest), before);
  assert.equal(fs.statSync(at(".codex/AGENTS.md")).mtimeMs, mtime);
});

test("prune removes only owned files whose source was deleted", (t) => {
  const { root, at, deploy } = setup(t);
  deploy("--force");
  write(at(".agents/skills/mine/SKILL.md"), "user skill\n");
  fs.rmSync(path.join(root, "skills/beta"), { recursive: true });

  deploy("--force");
  assert.ok(fs.existsSync(at(".agents/skills/beta/SKILL.md")), "no deletion without --prune");

  const r = deploy("--force", "--prune");
  assert.equal(r.status, 0, r.stderr);
  assert.equal(fs.existsSync(at(".agents/skills/beta")), false);
  assert.equal(fs.existsSync(at(".gemini/config/skills/beta")), false);
  assert.ok(fs.existsSync(at(".agents/skills/alpha/SKILL.md")));
  assert.equal(read(at(".agents/skills/mine/SKILL.md")), "user skill\n");
  const manifest = JSON.parse(read(at(".snows-harness/agents-manifest.json")));
  assert.equal(manifest.files[".agents/skills/beta/SKILL.md"], undefined);
});

test("prune keeps a stale file the user edited", (t) => {
  const { root, at, deploy } = setup(t);
  deploy("--force");
  write(at(".agents/skills/beta/SKILL.md"), "my edits\n");
  fs.rmSync(path.join(root, "skills/beta"), { recursive: true });
  const r = deploy("--force", "--prune");
  assert.equal(r.status, 0, r.stderr);
  assert.equal(read(at(".agents/skills/beta/SKILL.md")), "my edits\n");
  assert.match(r.stdout, /left in place/);
});

test("refuses to deploy when the AGENTS.md check fails", (t) => {
  const { root, home, deploy } = setup(t);
  write(path.join(root, "rules/common/a.md"), "x".repeat(25000));
  const r = deploy("--force");
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /24000-byte limit/);
  assert.deepEqual(fs.readdirSync(home), []);
});

test("without --force nothing is written non-interactively", (t) => {
  const { home, deploy } = setup(t);
  const r = deploy();
  assert.notEqual(r.status, 0);
  assert.deepEqual(fs.readdirSync(home), []);
});
