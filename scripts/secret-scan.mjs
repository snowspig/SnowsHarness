#!/usr/bin/env node
// Agent-independent secret scan used by the git hooks and the settle check.
// Findings name the file, line and kind only; the matched value is never printed.
//
//   node scripts/secret-scan.mjs [--root <repo>]
// Without options it scans the staged changes of the repo.
// Put "snows-allow-secret" on a line that holds an intentional fake value.
// Remove when an equivalent scanner runs in CI for every commit.
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const ALLOW_MARKER = "snows-allow-secret";
const MAX_FILE_BYTES = 2 * 1024 * 1024;

const PATTERNS = [
  { name: "API key (sk-)", re: /(?<![\w-])sk-(?:ant-|proj-)?([A-Za-z0-9_-]{20,})/g },
  { name: "AWS access key id", re: /\b(?:AKIA|ASIA)([0-9A-Z]{16})\b/g },
  { name: "GitHub token", re: /\b(?:gh[pousr]_([A-Za-z0-9]{36,})|github_pat_([A-Za-z0-9_]{50,}))/g },
  { name: "Google API key", re: /\bAIza([A-Za-z0-9_-]{35})/g },
  { name: "Slack token", re: /\bxox[abposr]-([A-Za-z0-9-]{10,})/g },
  { name: "Private key", re: /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP |ENCRYPTED )?PRIVATE KEY(?: BLOCK)?-----/g },
  { name: "Password in URL", re: /\b[a-z][a-z0-9+.-]*:\/\/[^\s:/@'"`]+:([^\s@/'"`$<{%*][^\s@/'"`$<{}%]{7,})@[\w.-]/gi },
  {
    name: "Hardcoded credential",
    re: /(?:password|passwd|secret|token|api_?key|access_?key)["']?\s*[:=]\s*["']([A-Za-z0-9_\-+/=.]{20,})["']/gi,
    mixed: true,
  },
];

const PLACEHOLDER = /example|sample|placeholder|changeme|change_me|your[_-]|dummy|redacted|xxxx|\*\*\*|<[^>]*>|^(.)\1+$/i;

export function isCredentialFile(rel) {
  const base = path.posix.basename(rel.replace(/\\/g, "/")).toLowerCase();
  if (base === ".env") return true;
  if (base.startsWith(".env.")) return !/\.(example|template|sample|dist)$/.test(base);
  if (/\.(pem|key|p12|pfx)$/.test(base)) return true;
  if (/^id_(rsa|ed25519|ecdsa|dsa)$/.test(base)) return true;
  return rel.replace(/\\/g, "/") === "settings.json";
}

export function scanLine(line) {
  if (line.includes(ALLOW_MARKER)) return [];
  const kinds = [];
  for (const { name, re, mixed } of PATTERNS) {
    for (const m of line.matchAll(re)) {
      const value = m[1] ?? m[2] ?? "";
      if (value && PLACEHOLDER.test(value)) continue;
      // A real credential mixes letters and digits; identifiers usually don't.
      if (mixed && !(/\d/.test(value) && /[A-Za-z]/.test(value))) continue;
      kinds.push(name);
      break;
    }
  }
  return kinds;
}

export function scanText(file, text) {
  const findings = [];
  text.split(/\r?\n/).forEach((line, i) => {
    for (const kind of scanLine(line)) findings.push({ file, line: i + 1, kind });
  });
  return findings;
}

export function git(root, args, { env = process.env, input } = {}) {
  return execFileSync("git", ["-C", root, "-c", "core.quotePath=false", ...args], {
    encoding: "utf8",
    env,
    input,
    maxBuffer: 256 * 1024 * 1024,
    stdio: [input === undefined ? "ignore" : "pipe", "pipe", "pipe"],
  });
}

const DIFF_FLAGS = ["--no-color", "--no-ext-diff", "--no-textconv", "--unified=0", "--src-prefix=a/", "--dst-prefix=b/", "--diff-filter=ACMRT"];

function unquotePath(p) {
  if (!p.startsWith('"')) return p;
  try { return JSON.parse(p); } catch { return p.slice(1, -1); }
}

// Scans only lines a unified diff adds. Handles concatenated diffs from git log -p.
export function scanDiff(diff) {
  const findings = [];
  let file = null;
  let lineNo = 0;
  let inHunk = false;
  for (const raw of diff.split("\n")) {
    if (raw.startsWith("diff --git ")) {
      file = null;
      inHunk = false;
      continue;
    }
    if (!inHunk && raw.startsWith("+++ ")) {
      const target = unquotePath(raw.slice(4).replace(/\t$/, ""));
      file = target === "/dev/null" ? null : target.replace(/^b\//, "");
      continue;
    }
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(raw);
    if (hunk) {
      inHunk = true;
      lineNo = Number(hunk[1]);
      continue;
    }
    if (!inHunk || !file) continue;
    if (raw.startsWith("+")) {
      for (const kind of scanLine(raw.slice(1))) findings.push({ file, line: lineNo, kind });
      lineNo += 1;
    } else if (raw.startsWith(" ")) {
      lineNo += 1;
    }
  }
  return findings;
}

function credentialFileFindings(names) {
  return [...new Set(names.filter(Boolean))]
    .filter(isCredentialFile)
    .map((file) => ({ file, line: 0, kind: "Credential file" }));
}

// pre-commit: the index git is about to commit (GIT_INDEX_FILE is honored).
export function scanStaged(root, env = process.env) {
  const names = git(root, ["diff", "--cached", "--name-only", "--diff-filter=ACMRT", "-z"], { env }).split("\0");
  const diff = git(root, ["diff", "--cached", ...DIFF_FLAGS], { env });
  return [...credentialFileFindings(names), ...scanDiff(diff)];
}

// Everything added by the commits selected with rev-list arguments.
export function scanCommits(root, revArgs, env = process.env) {
  const names = git(root, ["log", "--format=", "--name-only", "--diff-filter=ACMRT", "-m", "--first-parent", "-z", ...revArgs], { env })
    .split(/[\0\n]/);
  const diff = git(root, ["log", "-p", "--format=", "-m", "--first-parent", ...DIFF_FLAGS, ...revArgs], { env });
  return [...credentialFileFindings(names), ...scanDiff(diff)];
}

// Uncommitted work: changes to tracked files plus untracked, non-ignored files.
export function scanWorkspace(root, env = process.env) {
  const hasHead = (() => {
    try { git(root, ["rev-parse", "--verify", "-q", "HEAD"], { env }); return true; } catch { return false; }
  })();
  const findings = [];
  if (hasHead) {
    const names = git(root, ["diff", "HEAD", "--name-only", "--diff-filter=ACMRT", "-z"], { env }).split("\0");
    findings.push(...credentialFileFindings(names), ...scanDiff(git(root, ["diff", "HEAD", ...DIFF_FLAGS], { env })));
  } else {
    findings.push(...scanStaged(root, env));
  }
  const untracked = git(root, ["ls-files", "--others", "--exclude-standard", "-z"], { env }).split("\0").filter(Boolean);
  findings.push(...credentialFileFindings(untracked));
  for (const rel of untracked) {
    const abs = path.join(root, rel);
    let stat;
    try { stat = fs.lstatSync(abs); } catch { continue; }
    if (!stat.isFile() || stat.size > MAX_FILE_BYTES) continue;
    const buf = fs.readFileSync(abs);
    if (buf.includes(0)) continue;
    findings.push(...scanText(rel, buf.toString("utf8")));
  }
  return findings;
}

export function formatFindings(findings) {
  const seen = new Set();
  const lines = [];
  for (const f of findings) {
    const key = `${f.file}${f.line ? `:${f.line}` : ""}  ${f.kind}`;
    if (!seen.has(key)) {
      seen.add(key);
      lines.push(key);
    }
  }
  return lines.join("\n");
}

export function secretGate(findings) {
  if (findings.length === 0) return { ok: true, message: "no secrets found" };
  return {
    ok: false,
    message: `${findings.length} possible secret(s); remove them, or mark an intentional fake value with ${ALLOW_MARKER}`,
    details: formatFindings(findings),
  };
}

function main() {
  const argv = process.argv.slice(2);
  const i = argv.indexOf("--root");
  const root = i >= 0 ? path.resolve(argv[i + 1]) : REPO;
  const r = secretGate(scanStaged(root));
  console.log(`[secret-scan] ${r.ok ? "ok" : "FAIL"}: ${r.message}`);
  if (!r.ok) {
    console.error(r.details);
    process.exit(1);
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) main();
