#!/usr/bin/env node
// Adoption: compute what the candidate changed versus the repo, and land it
// on a git branch for human review. Never merges to main by itself.
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";

const COMPONENTS = ["rules", "agents", "commands"];

function listFiles(dir) {
  const out = [];
  if (!fs.existsSync(dir)) return out;
  for (const entry of fs.readdirSync(dir, { withFileTypes: true, recursive: true })) {
    if (!entry.isFile()) continue;
    const abs = path.join(entry.parentPath || entry.path, entry.name);
    out.push(path.relative(dir, abs).split(path.sep).join("/"));
  }
  return out;
}

// Files changed between the repo and the candidate, restricted to the three
// text components the proposer is allowed to edit.
export function computeDiff(repoRoot, candidateRoot) {
  const diffs = [];
  for (const comp of COMPONENTS) {
    const repoDir = path.join(repoRoot, comp);
    const candDir = path.join(candidateRoot, comp);
    const rels = new Set([...listFiles(repoDir), ...listFiles(candDir)]);
    for (const rel of rels) {
      const repoFile = path.join(repoDir, rel);
      const candFile = path.join(candDir, rel);
      const repoContent = fs.existsSync(repoFile) ? fs.readFileSync(repoFile, "utf8") : null;
      const candContent = fs.existsSync(candFile) ? fs.readFileSync(candFile, "utf8") : null;
      if (repoContent === candContent) continue;
      diffs.push({ rel: `${comp}/${rel}`, from: repoContent, to: candContent });
    }
  }
  return diffs.sort((a, b) => a.rel.localeCompare(b.rel));
}

export function applyToRepo(repoRoot, diffs) {
  const applied = [];
  for (const d of diffs) {
    const dest = path.join(repoRoot, d.rel);
    if (d.to === null) {
      fs.rmSync(dest, { force: true });
    } else {
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, d.to);
    }
    applied.push(d.rel);
  }
  return applied;
}

// Create a branch, apply the diff, commit, and return to the original branch.
// Only the diff's files are staged — `git add -A` here would sweep unrelated
// untracked working-tree files into the branch, and checking back out would
// silently remove them from the user's working tree.
export function landOnBranch(repoRoot, branchName, diffs, message) {
  const original = execFileSync(
    "git", ["-C", repoRoot, "rev-parse", "--abbrev-ref", "HEAD"], { encoding: "utf8" },
  ).trim();
  const applied = diffs.filter((d) => d.to !== null).map((d) => d.rel);
  execFileSync("git", ["-C", repoRoot, "checkout", "-b", branchName], { encoding: "utf8" });
  try {
    applyToRepo(repoRoot, diffs);
    if (applied.length > 0) {
      execFileSync("git", ["-C", repoRoot, "add", "--", ...applied], { encoding: "utf8" });
    }
    // Deletions need explicit staging too (pathspecs of removed files).
    const removed = diffs.filter((d) => d.to === null).map((d) => d.rel);
    if (removed.length > 0) {
      execFileSync("git", ["-C", repoRoot, "rm", "-q", "--", ...removed], { encoding: "utf8" });
    }
    execFileSync("git", ["-C", repoRoot, "commit", "-m", message], { encoding: "utf8" });
  } finally {
    execFileSync("git", ["-C", repoRoot, "checkout", original], { encoding: "utf8" });
  }
  return original;
}
