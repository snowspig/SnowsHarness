import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { applyRewrites, buildAgentsMd, stripFrontmatter, MAX_BYTES } from "../../scripts/build-agents-md.mjs";

const SCRIPT = fileURLToPath(new URL("../../scripts/build-agents-md.mjs", import.meta.url));

function fixture(t, rules, manifest) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "agents-md-"));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  fs.mkdirSync(path.join(root, "portable"));
  fs.writeFileSync(path.join(root, "portable", "manifest.json"), JSON.stringify(manifest));
  for (const [rel, content] of Object.entries(rules)) {
    const p = path.join(root, "rules", rel);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, content);
  }
  return root;
}

const cli = (root, ...args) =>
  spawnSync(process.execPath, [SCRIPT, "--root", root, ...args], { encoding: "utf8" });

test("strips leading YAML frontmatter only", () => {
  assert.equal(stripFrontmatter("---\r\npaths: '**/*.py'\r\n---\r\n# Body\r\n"), "# Body\n");
  assert.equal(stripFrontmatter("# Body\n\n---\n\nmore\n"), "# Body\n\n---\n\nmore\n");
});

test("builds scoped sections without frontmatter and skips excluded files", (t) => {
  const root = fixture(
    t,
    {
      "common/a.md": "# A\n",
      "common/skip.md": "# Skip me\n",
      "python/p.md": "---\npaths: ['*.py']\n---\n# Py\n",
    },
    {
      include: [{ path: "common/*.md" }, { path: "python/*.md", scope: "Python only" }],
      exclude: ["common/skip.md"],
    },
  );
  const { content, files } = buildAgentsMd({ root });
  assert.deepEqual(files, ["common/a.md", "python/p.md"]);
  assert.match(content, /自动生成，勿手改，源为 rules\//);
  assert.doesNotMatch(content, /Skip me|paths:/);
  assert.ok(content.indexOf("> Python only") < content.indexOf("# Py"));
});

test("oversized output fails --check", (t) => {
  const root = fixture(t, { "common/a.md": "x".repeat(MAX_BYTES) }, { include: ["common/*.md"] });
  const r = cli(root, "--check");
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /over the 24000-byte limit/);
});

test("a missing source fails --check", (t) => {
  const root = fixture(t, { "common/a.md": "# A\n" }, { include: ["common/nope.md"] });
  const r = cli(root, "--check");
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /missing rules source: common\/nope\.md/);
});

test("--check writes nothing and a plain run writes dist/AGENTS.md", (t) => {
  const root = fixture(t, { "common/a.md": "# A\n" }, { include: ["common/*.md"] });
  const out = path.join(root, "dist", "AGENTS.md");
  assert.equal(cli(root, "--check").status, 0);
  assert.equal(fs.existsSync(out), false);
  assert.equal(cli(root).status, 0);
  assert.match(fs.readFileSync(out, "utf8"), /# A/);
});

test("rewrites change only the generated copy of the targeted file", (t) => {
  const root = fixture(
    t,
    { "common/a.md": "Use CLAUDE.md\n", "common/b.md": "Keep CLAUDE.md\n" },
    {
      include: ["common/*.md"],
      rewrites: [
        { file: "common/a.md", from: "CLAUDE.md", to: "AGENTS.md" },
        { file: "common/a.md", from: "no longer present", to: "x" },
      ],
    },
  );
  const { content } = buildAgentsMd({ root });
  assert.match(content, /Use AGENTS\.md/);
  assert.match(content, /Keep CLAUDE\.md/);
  assert.equal(fs.readFileSync(path.join(root, "rules/common/a.md"), "utf8"), "Use CLAUDE.md\n");
});

test("a rewrite without a source string is rejected", () => {
  assert.throws(() => applyRewrites("body", [{ from: "", to: "x" }]), /non-empty 'from'/);
});

test("the repo manifest builds and leaves out Claude-only rules", () => {
  const { files, content } = buildAgentsMd();
  // Claude-only wording and tool names must not leak into the copy that
  // Codex, Antigravity and Grok Build read.
  assert.doesNotMatch(content, /CLAUDE\.md|\.claude\/|\/compact|\/init\b|\/plan-project|Agent tool|TodoWrite/);
  assert.ok(files.includes("common/coding-style.md"));
  assert.ok(files.includes("python/patterns.md"));
  assert.ok(files.includes("frontend/patterns.md"));
  assert.ok(files.includes("code-indexing.md"));
  for (const f of ["common/memory-palace.md", "harness-quality.md"]) {
    assert.ok(!files.includes(f), f);
  }
});

test("the portable copy exposes the shared memory and code index tools", () => {
  const { content } = buildAgentsMd();
  for (const tool of ["memory_recall", "memory_save", "code_search", "code_explore", "code_callers", "code_impact"]) {
    assert.ok(content.includes(tool), tool);
  }
  assert.doesNotMatch(content, /~\/\.claude|\.claude\//);
});

test("every manifest rewrite anchor still exists in its source rule", () => {
  const manifest = JSON.parse(fs.readFileSync(new URL("../../portable/manifest.json", import.meta.url), "utf8"));
  for (const r of manifest.rewrites ?? []) {
    const source = fs.readFileSync(new URL(`../../rules/${r.file}`, import.meta.url), "utf8");
    assert.ok(source.includes(r.from), `rewrite anchor missing from rules/${r.file}: ${JSON.stringify(r.from)}`);
  }
});
