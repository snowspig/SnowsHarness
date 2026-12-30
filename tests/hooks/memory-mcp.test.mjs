import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { MAX_FILES, MAX_INDEX_LINE, memoryDirFor, memoryRecall, memorySave, projectSlug, resolveProjectRoot } from "../../hooks/memory-store.mjs";
import { childEnv } from "../../scripts/verify-gates.mjs";
import { fakeKey, makeRepo } from "../helpers/git-repo.mjs";

const SERVER = fileURLToPath(new URL("../../hooks/memory-mcp.mjs", import.meta.url));

function tmp(t, prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

const save = (home, projectRoot, args) => memorySave({ home, projectRoot, ...args });

test("projectSlug mirrors Claude Code's directory naming", () => {
  assert.equal(projectSlug("D:\\Quant\\SnowsHarness"), "D--Quant-SnowsHarness");
  assert.equal(projectSlug("/srv/app"), "-srv-app");
  assert.equal(projectSlug("C:/Users/Tao/.t3/worktrees/x"), "C--Users-Tao--t3-worktrees-x");
});

test("memoryDirFor falls back to a case-insensitive directory match", (t) => {
  const home = tmp(t, "mem-home-");
  const dir = path.join(home, ".claude", "projects", "d--quant-snowsharness", "memory");
  fs.mkdirSync(dir, { recursive: true });
  // Windows is case-insensitive, so the returned spelling may differ; it must be the same directory.
  assert.equal(fs.realpathSync.native(memoryDirFor("D:/Quant/SnowsHarness", { home })), fs.realpathSync.native(dir));
});

test("resolveProjectRoot sends linked worktrees to the main checkout", (t) => {
  const { root, git } = makeRepo(t);
  const wt = `${root}-wt`;
  git("worktree", "add", wt, "-b", "feature");
  t.after(() => fs.rmSync(wt, { recursive: true, force: true }));
  assert.equal(resolveProjectRoot(root), root);
  assert.equal(resolveProjectRoot(wt), root);
});

test("a non-git directory is its own project", (t) => {
  const dir = tmp(t, "mem-proj-");
  assert.equal(resolveProjectRoot(dir), path.resolve(dir));
});

// Resolution reads .git directly: it must work with no git binary reachable.
test("resolveProjectRoot works without git on PATH and from a worktree subdirectory", (t) => {
  const { root, git, write, commit } = makeRepo(t);
  write("sub/dir/file.txt", "x\n");
  commit("subdir");
  const wt = `${root}-wt2`;
  git("worktree", "add", wt, "-b", "feature2");
  t.after(() => fs.rmSync(wt, { recursive: true, force: true }));
  const saved = process.env.PATH;
  process.env.PATH = path.join(root, "no-git-here");
  try {
    assert.equal(resolveProjectRoot(path.join(wt, "sub", "dir")), root);
    assert.equal(resolveProjectRoot(path.join(root, "sub", "dir")), root);
  } finally {
    process.env.PATH = saved;
  }
});

test("memoryRecall explains an empty store and lists saved memories", async (t) => {
  const home = tmp(t, "mem-home-");
  const project = tmp(t, "mem-proj-");
  assert.match(memoryRecall({ home, projectRoot: project }), /No shared memories/);
  await save(home, project, { name: "router-facts", description: "router version facts", type: "project", content: "base glm resolves to glm-5.4" });
  const index = memoryRecall({ home, projectRoot: project });
  assert.match(index, /router-facts: router version facts/);
  const hit = memoryRecall({ home, projectRoot: project, query: "glm" });
  assert.match(hit, /router-facts/);
  assert.match(hit, /base glm resolves to glm-5\.4/);
  assert.match(memoryRecall({ home, projectRoot: project, query: "zzz-nothing" }), /No memory matches/);
});

test("memorySave writes frontmatter and updates the index in place", async (t) => {
  const home = tmp(t, "mem-home-");
  const project = tmp(t, "mem-proj-");
  await save(home, project, { name: "deploy-order", description: "stage order for the harness rollout", type: "project", content: "first gates, then shared MCP" });
  const dir = memoryDirFor(project, { home });
  const text = fs.readFileSync(path.join(dir, "deploy-order.md"), "utf8");
  assert.match(text, /^---\nname: deploy-order\ndescription: "stage order for the harness rollout"\nmetadata:\n  type: project\n---\n/);
  const index = fs.readFileSync(path.join(dir, "MEMORY.md"), "utf8");
  const lines = index.split("\n");
  const heading = lines.findIndex((l) => l.trim() === "## Active Context");
  assert.ok(heading >= 0, "index needs an Active Context section");
  assert.ok(lines[heading + 1].startsWith("- [Deploy Order](deploy-order.md)"), lines[heading + 1]);
  assert.ok(!index.includes("_No active context yet._"));
  assert.ok(!index.includes("Wings"), "a new index must not carry the retired Wings table");

  await save(home, project, { name: "deploy-order", description: "stage order, updated", type: "project", content: "v2" });
  const index2 = fs.readFileSync(path.join(dir, "MEMORY.md"), "utf8");
  assert.match(index2, /\(deploy-order\.md\) — stage order, updated/);
  assert.equal(index2.split("(deploy-order.md)").length - 1, 1);
  assert.ok(fs.readFileSync(path.join(dir, "deploy-order.md"), "utf8").includes("v2"));
});

test("memorySave refuses secrets, bad arguments and hand-written files", async (t) => {
  const home = tmp(t, "mem-home-");
  const project = tmp(t, "mem-proj-");
  await assert.rejects(
    save(home, project, { name: "leak", description: "d", type: "project", content: `token: ${fakeKey()}` }),
    /possible secret \(GitHub token\) at line 1/,
  );
  await assert.rejects(
    save(home, project, { name: "Bad_Name", description: "d", type: "project", content: "x" }),
    /name must match/,
  );
  await assert.rejects(
    save(home, project, { name: "ok-name", description: "d", type: "wiki", content: "x" }),
    /type must be one of/,
  );
  await assert.rejects(
    save(home, project, { name: "ok-name", description: "d", type: "project", content: "  " }),
    /content must be/,
  );

  const dir = memoryDirFor(project, { home });
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, "hand-written.md"), "# my notes\nno frontmatter here\n");
  await assert.rejects(
    save(home, project, { name: "hand-written", description: "d", type: "project", content: "new body" }),
    /not overwriting a hand-written file/,
  );
  assert.ok(!fs.readFileSync(path.join(dir, "hand-written.md"), "utf8").includes("new body"));
});

test("the index line is capped and the store holds at most MAX_FILES memories", async (t) => {
  const home = tmp(t, "mem-home-");
  const project = tmp(t, "mem-proj-");
  await save(home, project, { name: "long-desc", description: "x".repeat(300), type: "reference", content: "body" });
  const dir = memoryDirFor(project, { home });
  const line = fs.readFileSync(path.join(dir, "MEMORY.md"), "utf8").split("\n").find((l) => l.startsWith("- ["));
  assert.ok(line.length <= MAX_INDEX_LINE, `index line is ${line.length} chars`);
  assert.ok(line.endsWith("…"));

  for (let i = 1; i < MAX_FILES; i += 1) {
    fs.writeFileSync(path.join(dir, `filler-${String(i).padStart(2, "0")}.md`), "seed\n");
  }
  await assert.rejects(
    save(home, project, { name: "one-too-many", description: "d", type: "project", content: "body" }),
    /limit 60/,
  );
  await save(home, project, { name: "long-desc", description: "update of an existing memory", type: "reference", content: "body2" });
});

// Objects are encoded; a string is sent as-is, so malformed lines can be tested.
function rpc(lines) {
  return `${lines.map((m) => (typeof m === "string" ? m : JSON.stringify(m))).join("\n")}\n`;
}

test("the MCP server serves save and recall over stdio JSON-RPC", (t) => {
  const home = tmp(t, "mem-home-");
  const project = tmp(t, "mem-proj-");
  const input = rpc([
    { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "t", version: "0" } } },
    { jsonrpc: "2.0", method: "notifications/initialized" },
    "{ broken json",
    "null",
    "42",
    { jsonrpc: "2.0", id: 2, method: "tools/list" },
    { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "memory_save", arguments: { name: "e2e-fact", description: "written through the server", type: "project", content: "saved via json-rpc" } } },
    { jsonrpc: "2.0", id: 4, method: "tools/call", params: { name: "memory_recall", arguments: { query: "json-rpc" } } },
    { jsonrpc: "2.0", id: 5, method: "tools/call", params: { name: "nope" } },
    { jsonrpc: "2.0", id: 6, method: "wat/unknown" },
  ]);
  const r = spawnSync(process.execPath, [SERVER], {
    input,
    encoding: "utf8",
    cwd: project,
    timeout: 30000,
    env: { ...childEnv(), HOME: home, USERPROFILE: home },
  });
  assert.equal(r.status, 0, r.stderr);
  const messages = r.stdout.split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l));
  const replies = new Map(messages.filter((m) => m.id !== undefined && m.id !== null).map((m) => [m.id, m]));
  assert.deepEqual(messages.filter((m) => m.error && m.id === null).map((m) => m.error.code), [-32700, -32600, -32600]);
  assert.equal(replies.get(1).result.serverInfo.name, "snows-memory");
  assert.deepEqual(replies.get(2).result.tools.map((x) => x.name), ["memory_recall", "memory_save"]);
  assert.equal(replies.get(3).result.isError, false);
  assert.match(replies.get(3).result.content[0].text, /saved e2e-fact/);
  const recalled = replies.get(4).result.content[0].text;
  assert.match(recalled, /e2e-fact/);
  assert.match(recalled, /saved via json-rpc/);
  assert.equal(replies.get(5).result.isError, true);
  assert.equal(replies.get(6).error.code, -32601);
  assert.ok(fs.existsSync(path.join(memoryDirFor(project, { home }), "e2e-fact.md")));
});

// Acceptance finding 2026-12-30: the tools must use the project resolved from
// the cwd (a linked worktree maps to the main checkout), not the cwd itself.
// The earlier e2e ran with cwd == project, where the two coincide, so only
// this worktree end-to-end run catches a resolver that is never wired in.
test("the server maps a linked worktree to the main checkout's memory", (t) => {
  const home = tmp(t, "mem-home-");
  const { root, git } = makeRepo(t);
  const wt = `${root}-wt3`;
  git("worktree", "add", wt, "-b", "feature3");
  t.after(() => fs.rmSync(wt, { recursive: true, force: true }));
  // Seed the main checkout's store the way an earlier session would have.
  const dir = path.join(home, ".claude", "projects", projectSlug(root), "memory");
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(
    path.join(dir, "main-only.md"),
    '---\nname: main-only\ndescription: "saved from the main checkout"\nmetadata:\n  type: project\n---\nmain checkout fact\n',
  );
  const r = spawnSync(process.execPath, [SERVER], {
    input: rpc([
      { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "t", version: "0" } } },
      { jsonrpc: "2.0", method: "notifications/initialized" },
      { jsonrpc: "2.0", id: 2, method: "tools/call", params: { name: "memory_recall", arguments: { query: "main" } } },
      { jsonrpc: "2.0", id: 3, method: "tools/call", params: { name: "memory_save", arguments: { name: "from-worktree", description: "saved from a worktree", type: "project", content: "worktree fact" } } },
    ]),
    encoding: "utf8",
    cwd: wt,
    timeout: 30000,
    env: { ...childEnv(), HOME: home, USERPROFILE: home },
  });
  assert.equal(r.status, 0, r.stderr);
  const replies = new Map(
    r.stdout.split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l)).filter((m) => m.id !== undefined && m.id !== null).map((m) => [m.id, m]),
  );
  assert.match(replies.get(2).result.content[0].text, /main checkout fact/);
  assert.equal(replies.get(3).result.isError, false);
  assert.ok(fs.existsSync(path.join(dir, "from-worktree.md")), "saved into the main checkout's store");
  assert.ok(!fs.existsSync(path.join(home, ".claude", "projects", projectSlug(wt))), "no separate store for the worktree");
});
