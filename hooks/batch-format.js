/**
 * Batch Format Hook (Stop)
 *
 * Collects all files written/edited during the session (tracked via
 * session-scoped temp file by track-written-files.js) and batch-runs
 * prettier/ruff format once at session end.
 *
 * Gates — a file is formatted only if BOTH hold:
 *   1. it lies inside the current project directory
 *   2. that project actually has a formatter configured
 * This prevents formatting files belonging to other projects/repos.
 *
 * Formatter commands are env-overridable (SNOWS_PRETTIER_CMD /
 * SNOWS_RUFF_CMD) so tests can inject fakes without npx.
 */

const fs = require("fs");
const os = require("os");
const path = require("path");
const { execSync } = require("child_process");

const PRETTIER_CMD =
  process.env.SNOWS_PRETTIER_CMD || "npx --no-install prettier --write";
const RUFF_CMD = process.env.SNOWS_RUFF_CMD || "ruff format";

const PRETTIER_EXTS = [
  ".js",
  ".jsx",
  ".ts",
  ".tsx",
  ".json",
  ".css",
  ".scss",
  ".html",
  ".md",
];
const RUFF_EXTS = [".py"];

// Session id: stdin field, then env fallback, then shared "default".
function getSessionId(input) {
  return String(
    input?.session_id || process.env.CLAUDE_CODE_SESSION_ID || "default",
  ).replace(/[^a-zA-Z0-9_-]/g, "_");
}

const trackerFileFor = (sid) =>
  path.join(os.tmpdir(), `claude-written-${sid}.json`);

function getWrittenFiles(sid) {
  try {
    return JSON.parse(fs.readFileSync(trackerFileFor(sid), "utf8"));
  } catch {
    return [];
  }
}

function clearTracker(sid) {
  try {
    fs.unlinkSync(trackerFileFor(sid));
  } catch {
    /* ignore */
  }
}

// Gate 1: file must be inside the current project.
function inProject(filePath, projectDir) {
  const rel = path.relative(projectDir, filePath);
  return rel !== "" && !rel.startsWith("..") && !path.isAbsolute(rel);
}

// Gate 2: project must actually have a formatter configured.
function hasPrettierConfig(projectDir) {
  const names = [
    ".prettierrc",
    ".prettierrc.json",
    ".prettierrc.yml",
    ".prettierrc.yaml",
    "prettier.config.js",
    "prettier.config.cjs",
    "prettier.config.mjs",
  ];
  if (names.some((n) => fs.existsSync(path.join(projectDir, n)))) return true;
  try {
    const pkg = JSON.parse(
      fs.readFileSync(path.join(projectDir, "package.json"), "utf8"),
    );
    return Boolean(
      pkg.prettier ||
      pkg.devDependencies?.prettier ||
      pkg.dependencies?.prettier,
    );
  } catch {
    return false;
  }
}

function hasRuffConfig(projectDir) {
  for (const n of ["ruff.toml", ".ruff.toml", "pyproject.toml"]) {
    const p = path.join(projectDir, n);
    if (
      fs.existsSync(p) &&
      (n !== "pyproject.toml" ||
        fs.readFileSync(p, "utf8").includes("[tool.ruff]"))
    )
      return true;
  }
  return false;
}

function formatFile(filePath, projectDir) {
  const ext = path.extname(filePath).toLowerCase();
  const absPath = path.resolve(filePath);

  if (!inProject(absPath, projectDir)) return "outside";
  if (!fs.existsSync(absPath)) return null;

  try {
    if (PRETTIER_EXTS.includes(ext)) {
      if (!hasPrettierConfig(projectDir)) return "no-config";
      execSync(`${PRETTIER_CMD} "${absPath}"`, {
        timeout: 10000,
        stdio: "pipe",
      });
      return "prettier";
    }
    if (RUFF_EXTS.includes(ext)) {
      if (!hasRuffConfig(projectDir)) return "no-config";
      execSync(`${RUFF_CMD} "${absPath}"`, { timeout: 10000, stdio: "pipe" });
      return "ruff";
    }
  } catch {
    return "error";
  }
  return null;
}

function main() {
  let input = "";
  try {
    input = fs.readFileSync(0, "utf8");
  } catch {
    return;
  }

  let stopInput = {};
  try {
    stopInput = JSON.parse(input);
  } catch {
    /* proceed with env fallback */
  }

  const sid = getSessionId(stopInput);
  const projectDir = process.env.SNOWS_PROJECT_DIR || process.cwd();

  const files = getWrittenFiles(sid);
  if (files.length === 0) return;

  const results = { prettier: 0, ruff: 0, skipped: 0, errors: 0 };

  for (const filePath of files) {
    const result = formatFile(filePath, projectDir);
    if (result === "prettier") results.prettier++;
    else if (result === "ruff") results.ruff++;
    else if (result === "error") results.errors++;
    else results.skipped++;
  }

  const total = results.prettier + results.ruff;
  if (total > 0) {
    console.error(
      `[BATCH FORMAT] Formatted ${total} files (prettier: ${results.prettier}, ruff: ${results.ruff})`,
    );
  }
  if (results.errors > 0) {
    console.error(
      `[BATCH FORMAT] ${results.errors} files had formatting errors`,
    );
  }

  clearTracker(sid);
}

main();
