#!/usr/bin/env node
// Agent-independent secret scan used by the git hooks and the settle check.
// Findings name the file, line and kind only; the matched value is never printed.
// Files git treats as binary (UTF-16 text, real binaries) are decoded when
// possible and otherwise reported as skipped instead of silently ignored.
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
const ZERO_SHA = "0".repeat(40);

const PATTERNS = [
  { name: "API key (sk-)", re: /(?<![\w-])sk-(?:ant-|proj-)?([A-Za-z0-9_-]{20,})/g },
  { name: "AWS access key id", re: /\b(?:AKIA|ASIA)([0-9A-Z]{16})\b/g },
  { name: "GitHub token", re: /\b(?:gh[pousr]_([A-Za-z0-9]{36,})|github_pat_([A-Za-z0-9_]{50,}))/g },
  { name: "Google API key", re: /\bAIza([A-Za-z0-9_-]{35})/g },
  { name: "Slack token", re: /\bxox[abposr]-([A-Za-z0-9-]{10,})/g },
  { name: "Stripe live key", re: /\b(?:sk|rk)_live_([A-Za-z0-9]{16,})/g },
  { name: "GitLab token", re: /\bglpat-([A-Za-z0-9_-]{20,})/g },
  { name: "npm token", re: /_authToken=([A-Za-z0-9._-]{20,})/g },
  { name: "JWT", re: /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\./g },
  { name: "Bearer token", re: /\bBearer\s+([A-Za-z0-9._~+/=-]{20,})/gi },
  { name: "Private key", re: /-----BEGIN (?:RSA |EC |DSA |OPENSSH |PGP |ENCRYPTED )?PRIVATE KEY(?: BLOCK)?-----/g },
  { name: "Password in URL", re: /\b[a-z][a-z0-9+.-]*:\/\/[^\s:/@'"`]+:([^\s@/'"`$<{%*][^\s@/'"`$<{}%]{7,})@[\w.-]/gi },
  {
    name: "Hardcoded credential",
    re: /(?:password|passwd|secret|token|api_?key|access_?key)["']?\s*[:=]\s*["']([A-Za-z0-9_\-+/=.]{20,})["']/gi,
    mixed: true,
  },
  // Letters-only values are real passwords often enough to flag them; the
  // stricter credential pattern above keeps the mixed-digit requirement.
  { name: "Hardcoded password", re: /(?:password|passwd|pwd)["']?\s*[:=]\s*["']([^\s"']{8,})["']/gi },
];

const PLACEHOLDER = /example|sample|placeholder|changeme|change_me|your[_-]|dummy|redacted|xxxx|\*\*\*|<[^>]*>|^(.)\1+$/i;

export function isCredentialFile(rel) {
  const relPath = rel.replace(/\\/g, "/");
  const base = path.posix.basename(relPath).toLowerCase();
  if (base === ".env") return true;
  if (base.startsWith(".env.")) return !/\.(example|template|sample|dist)$/.test(base);
  if (/\.(pem|key|p12|pfx|kdbx)$/.test(base)) return true;
  if (/^id_(rsa|ed25519|ecdsa|dsa)$/.test(base)) return true;
  if ([".envrc", ".npmrc", ".netrc", "_netrc", "secrets.yaml", "secrets.yml", "credentials"].includes(base)) return true;
  return relPath === "settings.json";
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

// git calls whole files "binary" when they contain NUL bytes, which hides
// their content from a unified diff. BOM-less UTF-16LE text (e.g. from
// PowerShell redirection) is the common Windows case, so decode it; any other
// binary is reported as skipped by the caller instead of silently ignored.
export function decodeBlob(buf) {
  if (buf.length < 2) return { text: buf.toString("utf8"), reason: null };
  let text = null;
  if (buf[0] === 0xff && buf[1] === 0xfe) {
    text = buf.toString("utf16le");
  } else if (buf[0] === 0xfe && buf[1] === 0xff) {
    const swapped = Buffer.from(buf);
    swapped.swap16();
    text = swapped.toString("utf16le");
  } else if (!buf.includes(0)) {
    return { text: buf.toString("utf8"), reason: null };
  } else if (buf.length % 2 === 0) {
    let nuls = 0;
    for (let i = 1; i < buf.length; i += 2) if (buf[i] === 0) nuls += 1;
    if (nuls > 0 && nuls >= (buf.length / 2) * 0.8) text = buf.toString("utf16le");
  }
  if (text === null) return { text: null, reason: "binary" };
  return { text: text.replace(/^\uFEFF/, ""), reason: null };
}

function catBlob(root, sha, env) {
  return execFileSync("git", ["-C", root, "-c", "core.quotePath=false", "cat-file", "blob", sha], {
    env,
    maxBuffer: 64 * 1024 * 1024,
    stdio: ["ignore", "pipe", "pipe"],
  });
}

// `:oldmode newmode oldsha newsha status<TAB>path` lines from --raw output.
function parseRawEntries(raw) {
  const entries = [];
  for (const line of raw.split("\n")) {
    if (!line.startsWith(":")) continue;
    const [meta, ...paths] = line.split("\t");
    const cols = meta.split(" ");
    const sha = cols[3];
    const status = (cols[4] ?? "").slice(0, 1);
    if (!/^[0-9a-f]{40}$/.test(sha) || sha === ZERO_SHA) continue;
    const rel = paths.at(-1);
    if (rel === undefined) continue;
    entries.push({ sha, rel: unquotePath(rel), status });
  }
  return entries;
}

// Scan full blob content for files the line-based diff scan cannot see:
// added and copied files, plus modified files git declined to diff as text.
function scanBlobs(root, env, entries, binaryPaths) {
  const findings = [];
  const skipped = [];
  const seen = new Set();
  for (const { sha, rel, status } of entries) {
    if (!(status === "A" || status === "C" || binaryPaths.has(rel))) continue;
    const key = `${sha}:${rel}`;
    if (seen.has(key)) continue;
    seen.add(key);
    let buf;
    try { buf = catBlob(root, sha, env); } catch { continue; }
    if (buf.length > MAX_FILE_BYTES) {
      skipped.push({ file: rel, reason: "oversized" });
      continue;
    }
    const { text, reason } = decodeBlob(buf);
    if (text === null) {
      skipped.push({ file: rel, reason });
      continue;
    }
    findings.push(...scanText(rel, text));
  }
  return { findings, skipped };
}

function dedupe(findings) {
  const seen = new Set();
  return findings.filter((f) => {
    const key = `${f.file}:${f.line}:${f.kind}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

// The b/ path of a "diff --git a/... b/..." header (git quotes both sides
// when a path needs quoting; renames keep a/old b/new).
function headerBPath(header) {
  const body = header.slice("diff --git ".length).replace(/"/g, "");
  const i = body.lastIndexOf(" b/");
  return i >= 0 ? body.slice(i + 3) : body.replace(/^a\//, "");
}

// Scans only lines a unified diff adds. Handles concatenated diffs from
// git log -p. Also reports which files git declined to diff as text, so the
// caller can cover them through their blob content.
export function scanDiff(diff) {
  const findings = [];
  const binaryPaths = new Set();
  let file = null;
  let headerPath = null;
  let lineNo = 0;
  let inHunk = false;
  for (const raw of diff.split("\n")) {
    if (raw.startsWith("diff --git ")) {
      file = null;
      inHunk = false;
      headerPath = headerBPath(raw);
      continue;
    }
    if (!inHunk && raw.startsWith("Binary files") && raw.endsWith(" differ")) {
      if (headerPath) binaryPaths.add(headerPath);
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
  return { findings, binaryPaths };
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
  const { findings, binaryPaths } = scanDiff(diff);
  const raw = git(root, ["diff", "--cached", "--raw", "--no-abbrev", "--diff-filter=ACMRT"], { env });
  const blob = scanBlobs(root, env, parseRawEntries(raw), binaryPaths);
  return {
    findings: dedupe([...credentialFileFindings(names), ...findings, ...blob.findings]),
    skipped: blob.skipped,
  };
}

// Everything added by the commits selected with rev-list arguments.
export function scanCommits(root, revArgs, env = process.env) {
  const names = git(root, ["log", "--format=", "--name-only", "--diff-filter=ACMRT", "-m", "--first-parent", "-z", ...revArgs], { env })
    .split(/[\0\n]/);
  const diff = git(root, ["log", "-p", "--format=", "-m", "--first-parent", ...DIFF_FLAGS, ...revArgs], { env });
  const { findings, binaryPaths } = scanDiff(diff);
  const raw = git(root, ["log", "--format=", "--raw", "--no-abbrev", "-m", "--first-parent", "--diff-filter=ACMRT", ...revArgs], { env });
  const blob = scanBlobs(root, env, parseRawEntries(raw), binaryPaths);
  return {
    findings: dedupe([...credentialFileFindings(names), ...findings, ...blob.findings]),
    skipped: blob.skipped,
  };
}

// Uncommitted work: changes to tracked files plus untracked, non-ignored files.
export function scanWorkspace(root, env = process.env) {
  const hasHead = (() => {
    try { git(root, ["rev-parse", "--verify", "-q", "HEAD"], { env }); return true; } catch { return false; }
  })();
  const findings = [];
  const skipped = [];
  if (hasHead) {
    const names = git(root, ["diff", "HEAD", "--name-only", "--diff-filter=ACMRT", "-z"], { env }).split("\0");
    const { findings: diffFindings, binaryPaths } = scanDiff(git(root, ["diff", "HEAD", ...DIFF_FLAGS], { env }));
    findings.push(...credentialFileFindings(names), ...diffFindings);
    const raw = git(root, ["diff", "HEAD", "--raw", "--no-abbrev", "--diff-filter=ACMRT"], { env });
    const blob = scanBlobs(root, env, parseRawEntries(raw), binaryPaths);
    findings.push(...blob.findings);
    skipped.push(...blob.skipped);
  } else {
    const staged = scanStaged(root, env);
    findings.push(...staged.findings);
    skipped.push(...staged.skipped);
  }
  const untracked = git(root, ["ls-files", "--others", "--exclude-standard", "-z"], { env }).split("\0").filter(Boolean);
  findings.push(...credentialFileFindings(untracked));
  for (const rel of untracked) {
    const abs = path.join(root, rel);
    let stat;
    try { stat = fs.lstatSync(abs); } catch { continue; }
    if (!stat.isFile()) continue;
    if (stat.size > MAX_FILE_BYTES) {
      skipped.push({ file: rel, reason: "oversized" });
      continue;
    }
    const { text, reason } = decodeBlob(fs.readFileSync(abs));
    if (text === null) {
      skipped.push({ file: rel, reason });
      continue;
    }
    findings.push(...scanText(rel, text));
  }
  return { findings, skipped };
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

function skipNote(skipped) {
  if (skipped.length === 0) return "";
  const kinds = [...new Set(skipped.map((s) => s.reason))].join("/");
  const files = skipped.slice(0, 5).map((s) => s.file).join(", ");
  const more = skipped.length > 5 ? `, …+${skipped.length - 5} more` : "";
  return ` (${skipped.length} file(s) skipped as ${kinds}: ${files}${more})`;
}

export function secretGate(findings, skipped = []) {
  const note = skipNote(skipped);
  if (findings.length === 0) return { ok: true, message: `no secrets found${note}` };
  return {
    ok: false,
    message: `${findings.length} possible secret(s); remove them, or mark an intentional fake value with ${ALLOW_MARKER}${note}`,
    details: formatFindings(findings),
  };
}

function parseRoot(argv) {
  const i = argv.indexOf("--root");
  if (i < 0) return REPO;
  const value = argv[i + 1];
  if (!value) {
    console.error("usage: node scripts/secret-scan.mjs [--root <repo>]");
    process.exit(2);
  }
  return path.resolve(value);
}

function main() {
  const root = parseRoot(process.argv.slice(2));
  const { findings, skipped } = scanStaged(root);
  const r = secretGate(findings, skipped);
  console.log(`[secret-scan] ${r.ok ? "ok" : "FAIL"}: ${r.message}`);
  if (!r.ok) {
    console.error(r.details);
    process.exit(1);
  }
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) main();
