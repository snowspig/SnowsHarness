#!/usr/bin/env node
// Deploys the portable rules (dist/AGENTS.md) and skills/ to Codex,
// Antigravity and Grok Build. Runs beside deploy.ps1 and never touches ~/.claude.
//
//   node scripts/deploy-agents.mjs [--dry-run] [--force]
//        [--target codex,antigravity,grok,all] [--prune] [--root <repo>]
// SNOWS_AGENTS_HOME overrides the user home directory (used by tests).
// Paths are documented with sources in docs/multi-agent.md.
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import readline from "node:readline/promises";
import { fileURLToPath } from "node:url";
import { buildAgentsMd, writeAgentsMd } from "./build-agents-md.mjs";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const MANIFEST = ".snows-harness/agents-manifest.json";

// Grok Build's User Rules have no file. A local plugin can carry an always-on rule,
// and T3 Code's Cursor runtime loads plugins from this directory.
const GROK_PLUGIN = ".cursor/plugins/local/snows-harness";

export const TARGETS = {
  codex: { rules: ".codex/AGENTS.md", skills: ".agents/skills" },
  // ~/.gemini/AGENTS.md is read by every Antigravity surface and is the file T3 Code carries into its profile.
  antigravity: { rules: ".gemini/AGENTS.md", skills: ".gemini/config/skills" },
  // Skills are shared with Codex: Grok Build reads ~/.agents/skills, so a second copy would duplicate every skill.
  grok: {
    rules: `${GROK_PLUGIN}/rules/snows-harness.mdc`,
    plugin: `${GROK_PLUGIN}/.cursor-plugin/plugin.json`,
    skills: ".agents/skills",
  },
};

const GROK_PLUGIN_MANIFEST = JSON.stringify({
  name: "snows-harness",
  displayName: "SnowsHarness",
  description: "SnowsHarness portable rules, generated from rules/ by npm run deploy:agents.",
  version: "1.0.0",
  rules: ["rules/snows-harness.mdc"],
}, null, 2) + "\n";

export const toGrokRule = (content) =>
  `---\ndescription: SnowsHarness portable rules\nalwaysApply: true\n---\n\n${content}`;

export const sha256 = (buf) => crypto.createHash("sha256").update(buf).digest("hex");
export const agentsHome = (env = process.env) => path.resolve(env.SNOWS_AGENTS_HOME || os.homedir());
const abs = (home, rel) => path.join(home, ...rel.split("/"));

export function parseTargets(value = "all") {
  const names = value.split(",").map((s) => s.trim()).filter(Boolean);
  if (names.length === 0) throw new Error("--target needs a value");
  if (names.includes("all")) return Object.keys(TARGETS);
  for (const n of names) {
    if (!Object.hasOwn(TARGETS, n)) {
      throw new Error(`unknown target: ${n} (expected ${Object.keys(TARGETS).join("|")}|all)`);
    }
  }
  return [...new Set(names)];
}

function listFiles(dir, prefix = "") {
  return fs.readdirSync(dir, { withFileTypes: true })
    .sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))
    .flatMap((e) => {
      const rel = prefix ? `${prefix}/${e.name}` : e.name;
      return e.isDirectory() ? listFiles(path.join(dir, e.name), rel) : [rel];
    });
}

function readSkills(root) {
  const dir = path.join(root, "skills");
  if (!fs.existsSync(dir)) throw new Error(`missing skills directory: ${dir}`);
  const out = [];
  for (const e of fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    if (!e.isDirectory()) continue;
    const skillDir = path.join(dir, e.name);
    if (!fs.existsSync(path.join(skillDir, "SKILL.md"))) throw new Error(`skills/${e.name}/SKILL.md is missing`);
    for (const rel of listFiles(skillDir)) {
      out.push({ rel: `${e.name}/${rel}`, source: `skills/${e.name}/${rel}`, data: fs.readFileSync(path.join(skillDir, rel)) });
    }
  }
  return out;
}

export function desiredFiles(root, targets) {
  const { content } = buildAgentsMd({ root });
  const skills = readSkills(root);
  const files = new Map();
  const add = (rel, source, data) => {
    if (!files.has(rel)) files.set(rel, { rel, source, data, hash: sha256(data) });
  };
  for (const t of targets) {
    const { rules, plugin, skills: dir } = TARGETS[t];
    if (plugin) {
      add(plugin, "grok-plugin-manifest", Buffer.from(GROK_PLUGIN_MANIFEST, "utf8"));
      add(rules, "dist/AGENTS.md", Buffer.from(toGrokRule(content), "utf8"));
    } else {
      add(rules, "dist/AGENTS.md", Buffer.from(content, "utf8"));
    }
    for (const s of skills) add(`${dir}/${s.rel}`, s.source, s.data);
  }
  return { content, files };
}

function ownersOf(rel) {
  if (typeof rel !== "string" || rel.split("/").some((s) => s === ".." || s === "." || s === "" || s.includes("\\"))) return [];
  return Object.entries(TARGETS)
    .filter(([, t]) => rel === t.rules || rel === t.plugin || rel.startsWith(`${t.skills}/`))
    .map(([name]) => name);
}

export function readManifest(home) {
  const p = abs(home, MANIFEST);
  if (!fs.existsSync(p)) return { version: 1, files: {} };
  const m = JSON.parse(fs.readFileSync(p, "utf8"));
  if (!m || typeof m.files !== "object" || m.files === null) throw new Error(`invalid manifest: ${p}`);
  return m;
}

function sourceGone(root, source) {
  return typeof source === "string" && source.startsWith("skills/") && !fs.existsSync(path.join(root, source));
}

export function staleFiles(root, home, targets, desired) {
  const manifest = readManifest(home);
  return Object.entries(manifest.files)
    .filter(([rel, rec]) =>
      !desired.has(rel) && ownersOf(rel).some((t) => targets.includes(t)) && sourceGone(root, rec?.source))
    .map(([rel, rec]) => ({ rel, ...rec }));
}

function plan(root, home, targets, desired, prune) {
  const manifest = readManifest(home);
  const actions = [];
  for (const f of desired.values()) {
    const dest = abs(home, f.rel);
    const rec = manifest.files[f.rel];
    const stat = fs.lstatSync(dest, { throwIfNoEntry: false });
    if (!stat) { actions.push({ kind: "create", ...f }); continue; }
    if (!stat.isFile()) throw new Error(`refusing to replace a non-regular file: ${dest}`);
    const current = sha256(fs.readFileSync(dest));
    if (current === f.hash) {
      if (rec?.hash !== f.hash || rec?.source !== f.source) actions.push({ kind: "track", ...f });
    } else if (rec?.hash === current) {
      actions.push({ kind: "update", ...f });
    } else {
      actions.push({ kind: "replace", ...f, reason: rec ? "modified since last deploy" : "not owned by SnowsHarness" });
    }
  }
  if (prune) {
    for (const s of staleFiles(root, home, targets, desired)) {
      const dest = abs(home, s.rel);
      const stat = fs.lstatSync(dest, { throwIfNoEntry: false });
      if (!stat) { actions.push({ kind: "forget", rel: s.rel }); continue; }
      if (!stat.isFile() || sha256(fs.readFileSync(dest)) !== s.hash) {
        actions.push({ kind: "keep", rel: s.rel });
        continue;
      }
      actions.push({ kind: "prune", rel: s.rel });
    }
  }
  return { manifest, actions };
}

function backup(dest, stamp) {
  let b = `${dest}.bak-${stamp}`;
  for (let n = 1; fs.existsSync(b); n++) b = `${dest}.bak-${stamp}-${n}`;
  fs.copyFileSync(dest, b);
  return b;
}

function removeEmptyParents(home, rel) {
  const base = Object.values(TARGETS).map((t) => t.skills).find((s) => rel.startsWith(`${s}/`));
  if (!base) return;
  const stop = abs(home, base);
  let dir = path.dirname(abs(home, rel));
  while (dir !== stop && dir.startsWith(stop + path.sep) && fs.readdirSync(dir).length === 0) {
    fs.rmdirSync(dir);
    dir = path.dirname(dir);
  }
}

function describe(home, a) {
  const dest = abs(home, a.rel);
  switch (a.kind) {
    case "replace": return `replace ${dest} (${a.reason}; backup as ${path.basename(dest)}.bak-<timestamp>)`;
    case "track": return `track   ${dest} (content already matches)`;
    case "forget": return `forget  ${dest} (already gone)`;
    case "keep": return `keep    ${dest} (source removed but file was modified; left in place)`;
    default: return `${a.kind.padEnd(7)} ${dest}`;
  }
}

function apply(root, home, content, manifest, actions, log) {
  writeAgentsMd(root, content);
  if (actions.length === 0) return;
  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
  const files = { ...manifest.files };
  try {
    for (const a of actions) {
      const dest = abs(home, a.rel);
      if (a.kind === "prune" || a.kind === "forget") {
        if (a.kind === "prune") {
          fs.unlinkSync(dest);
          removeEmptyParents(home, a.rel);
        }
        delete files[a.rel];
        log(describe(home, a));
        continue;
      }
      if (a.kind === "keep") { log(describe(home, a)); continue; }
      if (a.kind === "replace") {
        const b = backup(dest, stamp);
        log(`backup  ${dest} -> ${b} (${a.reason})`);
      }
      if (a.kind !== "track") {
        fs.mkdirSync(path.dirname(dest), { recursive: true });
        fs.writeFileSync(dest, a.data);
      }
      files[a.rel] = { hash: a.hash, source: a.source, targets: ownersOf(a.rel) };
      log(a.kind === "replace" ? `update  ${dest}` : describe(home, a));
    }
  } finally {
    const m = abs(home, MANIFEST);
    fs.mkdirSync(path.dirname(m), { recursive: true });
    const sorted = Object.fromEntries(Object.keys(files).sort().map((k) => [k, files[k]]));
    fs.writeFileSync(m, JSON.stringify({ version: 1, files: sorted }, null, 2) + "\n");
    log(`write   ${m}`);
  }
}

function notices(home, targets, log) {
  if (targets.includes("codex")) {
    const override = abs(home, ".codex/AGENTS.override.md");
    if (fs.existsSync(override)) log(`[codex] warning: ${override} takes precedence over ~/.codex/AGENTS.md`);
    const codexHome = process.env.CODEX_HOME;
    if (codexHome && path.resolve(codexHome) !== abs(home, ".codex")) {
      log(`[codex] warning: CODEX_HOME=${codexHome}; this deployer only writes ~/.codex/AGENTS.md`);
    }
  }
}

export async function deployAgents({ root = REPO, home = agentsHome(), targets = parseTargets(), dryRun = false, force = false, prune = false, log = console.log, confirm } = {}) {
  const { content, files } = desiredFiles(root, targets);
  const { manifest, actions } = plan(root, home, targets, files, prune);
  const changes = actions.filter((a) => a.kind !== "keep");
  log(`[deploy-agents] targets: ${targets.join(", ")}; home: ${home}${dryRun ? " (dry-run)" : ""}`);
  let applied = false;
  if (dryRun) {
    for (const a of actions) log(`would ${describe(home, a)}`);
    if (changes.length === 0) log("[deploy-agents] up to date");
    else log(`[deploy-agents] ${changes.length} change(s) pending; nothing written`);
  } else if (changes.length === 0) {
    writeAgentsMd(root, content);
    for (const a of actions) log(describe(home, a));
    log("[deploy-agents] up to date");
  } else {
    if (!force) {
      for (const a of actions) log(`would ${describe(home, a)}`);
      if (!(confirm && (await confirm(changes.length)))) {
        throw new Error("not confirmed; rerun with --force to deploy or --dry-run to preview");
      }
    }
    apply(root, home, content, manifest, actions, log);
    log(`[deploy-agents] applied ${changes.length} change(s)`);
    applied = true;
  }
  notices(home, targets, log);
  return { actions, applied };
}

export function parseArgs(argv, allowed) {
  const opts = {};
  for (let i = 0; i < argv.length; i++) {
    const [flag, inline] = argv[i].split(/=(.*)/s);
    const kind = allowed[flag];
    if (!kind) throw new Error(`unknown argument: ${argv[i]}`);
    if (kind === "bool") { opts[flag.slice(2)] = true; continue; }
    const v = inline ?? argv[++i];
    if (v === undefined || v.startsWith("--")) throw new Error(`${flag} needs a value`);
    opts[flag.slice(2)] = v;
  }
  return opts;
}

async function askTty(n) {
  if (!process.stdin.isTTY) return false;
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  const answer = await rl.question(`Apply ${n} change(s)? [y/N] `);
  rl.close();
  return /^y(es)?$/i.test(answer.trim());
}

async function main() {
  try {
    const o = parseArgs(process.argv.slice(2), {
      "--dry-run": "bool", "--force": "bool", "--prune": "bool", "--target": "value", "--root": "value",
    });
    await deployAgents({
      root: o.root ? path.resolve(o.root) : REPO,
      targets: parseTargets(o.target),
      dryRun: !!o["dry-run"],
      force: !!o.force,
      prune: !!o.prune,
      confirm: askTty,
    });
  } catch (e) {
    console.error(`[deploy-agents] FAIL: ${e.message}`);
    process.exit(1);
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) await main();
