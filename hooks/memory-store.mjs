// Shared per-project memory store behind the snows-memory MCP server.
// The store is Claude Code's native memory directory
// (~/.claude/projects/<slug>/memory/), so what any agent saves here is what
// Claude and the other agents read in their next session.
// Remove when agents share one native cross-session memory service.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { ALLOW_MARKER, scanLine } from "../scripts/secret-scan.mjs";

export const MAX_FILES = 60;
export const MAX_CONTENT = 8000;
export const MAX_INDEX_LINE = 200;
export const TYPES = ["user", "feedback", "project", "reference"];
const RECALL_LIMIT = 8;
const SNIPPET_CAP = 1500;
const LOCK_DELAY_MS = 100;
const LOCK_TIMEOUT_MS = 5000;

// Claude Code names project directories by replacing every non-alphanumeric
// character with "-": D:\Quant\SnowsHarness -> D--Quant-SnowsHarness.
export function projectSlug(projectRoot) {
  return projectRoot.replace(/[^A-Za-z0-9]/g, "-");
}

function readText(file) {
  try {
    return fs.readFileSync(file, "utf8");
  } catch {
    return null;
  }
}

// The checkout that owns the .git entry found at `root`. In a linked worktree
// .git is a file holding "gitdir: <dir>", and <dir>/commondir names the .git
// directory shared with the main checkout.
function mainCheckoutOf(root) {
  const dotGit = path.join(root, ".git");
  if (fs.statSync(dotGit).isDirectory()) return root;
  const match = /^gitdir:\s*(.+)$/m.exec(readText(dotGit) ?? "");
  if (!match) return root;
  const gitDir = path.resolve(root, match[1].trim());
  const commonDirRef = readText(path.join(gitDir, "commondir"));
  if (commonDirRef === null) return root; // a separate git dir, not a linked worktree
  const commonDir = path.resolve(gitDir, commonDirRef.trim());
  return path.basename(commonDir) === ".git" ? path.dirname(commonDir) : root;
}

// The main checkout, not the cwd: T3 worktrees live outside the repo and must
// share the main checkout's memory. Reads .git directly and never spawns git:
// some agents start MCP servers in an environment where no git binary is
// reachable, and a failed lookup would silently split the memory by worktree.
export function resolveProjectRoot(cwd) {
  const start = path.resolve(cwd);
  let dir = start;
  for (;;) {
    let hasGitEntry = true;
    try {
      fs.accessSync(path.join(dir, ".git"));
    } catch {
      hasGitEntry = false;
    }
    if (hasGitEntry) return mainCheckoutOf(dir);
    const parent = path.dirname(dir);
    if (parent === dir) return start;
    dir = parent;
  }
}

export function memoryDirFor(projectRoot, { home = os.homedir() } = {}) {
  const projectsDir = path.join(home, ".claude", "projects");
  const slug = projectSlug(projectRoot);
  const exact = path.join(projectsDir, slug, "memory");
  if (fs.existsSync(exact)) return exact;
  try {
    // Claude Code may store a lower-cased drive letter (d--Quant-...).
    for (const entry of fs.readdirSync(projectsDir, { withFileTypes: true })) {
      if (entry.isDirectory() && entry.name.toLowerCase() === slug.toLowerCase()) {
        return path.join(projectsDir, entry.name, "memory");
      }
    }
  } catch {
    // projects dir does not exist yet
  }
  return exact; // created by the first memory_save
}

function parseFrontmatter(text) {
  const match = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(text);
  if (!match) return null;
  const fields = {};
  for (const line of match[1].split(/\r?\n/)) {
    const kv = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(line.trim());
    if (!kv) continue;
    let value = kv[2].trim();
    if (/^".*"$/.test(value)) {
      try { value = JSON.parse(value); } catch { value = value.slice(1, -1); }
    }
    fields[kv[1]] = value;
  }
  return fields;
}

function truncate(text, cap) {
  return text.length <= cap ? text : `${text.slice(0, cap - 1)}…`;
}

function listMemories(dir) {
  return fs.readdirSync(dir, { withFileTypes: true })
    .filter((e) => e.isFile() && e.name.endsWith(".md") && e.name !== "MEMORY.md")
    .map((e) => e.name)
    .sort();
}

export function memoryRecall({ projectRoot, home, query } = {}) {
  const dir = memoryDirFor(projectRoot, { home });
  if (!fs.existsSync(dir)) return `No shared memories for ${projectRoot} yet.`;
  const files = listMemories(dir);
  // The project root comes first so the caller can see which project it got.
  const header = `Shared memory for ${projectRoot}: ${files.length} ${files.length === 1 ? "entry" : "entries"} (${dir})`;
  if (!query || !query.trim()) {
    const index = fs.existsSync(path.join(dir, "MEMORY.md"))
      ? fs.readFileSync(path.join(dir, "MEMORY.md"), "utf8").trim()
      : "";
    const listed = files.map((name) => {
      const fm = parseFrontmatter(fs.readFileSync(path.join(dir, name), "utf8"));
      return `- ${name.replace(/\.md$/, "")}: ${fm?.description ?? "(no description)"}`;
    });
    return [header, index, ...listed].filter(Boolean).join("\n");
  }
  const terms = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const scored = [];
  for (const name of files) {
    const text = fs.readFileSync(path.join(dir, name), "utf8");
    const fm = parseFrontmatter(text) ?? {};
    const body = text.replace(/^---[\s\S]*?---(?:\r?\n)/, "").toLowerCase();
    let score = 0;
    for (const term of terms) {
      if (String(fm.name ?? "").toLowerCase().includes(term)) score += 3;
      if (String(fm.description ?? "").toLowerCase().includes(term)) score += 3;
      score += body.split(term).length - 1;
    }
    if (score > 0) scored.push({ score, name, text });
  }
  if (scored.length === 0) return `${header}\nNo memory matches ${JSON.stringify(query)}.`;
  scored.sort((a, b) => b.score - a.score || a.name.localeCompare(b.name));
  const hits = scored.slice(0, RECALL_LIMIT)
    .map((s) => `## ${s.name.replace(/\.md$/, "")} (score ${s.score})\n${truncate(s.text.trim(), SNIPPET_CAP)}`);
  return [header, ...hits].join("\n\n");
}

function validateSave({ name, description, type, content }) {
  const problems = [];
  if (typeof name !== "string" || !/^[a-z0-9][a-z0-9-]{0,63}$/.test(name)) {
    problems.push("name must match ^[a-z0-9][a-z0-9-]{0,63}$");
  }
  if (typeof description !== "string" || description.length < 1 || description.length > 300 || /\r|\n/.test(description)) {
    problems.push("description must be a single line of 1-300 characters");
  }
  if (!TYPES.includes(type)) problems.push(`type must be one of: ${TYPES.join(", ")}`);
  if (typeof content !== "string" || content.trim().length < 1 || content.length > MAX_CONTENT) {
    problems.push(`content must be 1-${MAX_CONTENT} characters`);
  }
  return problems;
}

function indexLine(name, description) {
  const title = name.split("-").map((word) => (word ? word[0].toUpperCase() + word.slice(1) : word)).join(" ");
  let line = `- [${title}](${name}.md) — ${description}`;
  return line.length > MAX_INDEX_LINE ? `${line.slice(0, MAX_INDEX_LINE - 1)}…` : line;
}

function updateIndex(dir, name, description) {
  const file = path.join(dir, "MEMORY.md");
  const line = indexLine(name, description);
  const link = `](${name}.md)`;
  const lines = fs.existsSync(file)
    ? fs.readFileSync(file, "utf8").split("\n")
    : ["# Memory", "", "## Active Context", "", "_No active context yet._", ""];
  const at = lines.findIndex((l) => l.includes(link));
  if (at >= 0) {
    lines[at] = line;
  } else {
    const heading = lines.findIndex((l) => l.trim() === "## Active Context");
    if (heading < 0) {
      lines.splice(1, 0, "", "## Active Context", "", line);
    } else {
      let insertAt = heading + 1;
      for (let i = heading + 1; i < lines.length; i += 1) {
        const trimmed = lines[i].trim();
        if (trimmed.startsWith("## ")) break;
        if (lines[i].startsWith("- ")) insertAt = i + 1;
      }
      lines.splice(insertAt, 0, line);
    }
    const placeholder = lines.findIndex((l) => l.trim() === "_No active context yet._");
    if (placeholder >= 0) lines.splice(placeholder, 1);
  }
  fs.writeFileSync(file, `${lines.join("\n").replace(/\n*$/, "\n")}`);
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

export async function memorySave({ projectRoot, home, name, description, type, content }) {
  const problems = validateSave({ name, description, type, content });
  if (problems.length > 0) throw new Error(problems.join("; "));
  for (const [i, text] of content.split(/\r?\n/).entries()) {
    const kinds = scanLine(text);
    if (kinds.length > 0) {
      throw new Error(`possible secret (${kinds.join(", ")}) at line ${i + 1} of content; refused — intentional fakes need ${ALLOW_MARKER} on the line`);
    }
  }
  const dir = memoryDirFor(projectRoot, { home });
  fs.mkdirSync(dir, { recursive: true });
  const lockDir = path.join(dir, ".memory.lock");
  const deadline = Date.now() + LOCK_TIMEOUT_MS;
  for (;;) {
    try {
      fs.mkdirSync(lockDir);
      break;
    } catch (e) {
      if (e.code !== "EEXIST") throw e;
      if (Date.now() > deadline) fs.rmSync(lockDir, { recursive: true, force: true }); // stale lock
      else await sleep(LOCK_DELAY_MS);
    }
  }
  try {
    const file = path.join(dir, `${name}.md`);
    if (fs.existsSync(file)) {
      const fm = parseFrontmatter(fs.readFileSync(file, "utf8"));
      if (!fm || fm.name !== name) {
        throw new Error(`${name}.md already exists without matching frontmatter; not overwriting a hand-written file`);
      }
    } else if (listMemories(dir).length >= MAX_FILES) {
      throw new Error(`memory store holds ${MAX_FILES} memories (limit ${MAX_FILES}); merge or delete some first`);
    }
    const body = [
      "---",
      `name: ${name}`,
      `description: ${JSON.stringify(description)}`,
      "metadata:",
      `  type: ${type}`,
      "---",
      "",
      content.trimEnd(),
      "",
    ].join("\n");
    fs.writeFileSync(file, body);
    updateIndex(dir, name, description);
    return `saved ${name}.md for ${projectRoot} and updated MEMORY.md`;
  } finally {
    fs.rmSync(lockDir, { recursive: true, force: true });
  }
}
