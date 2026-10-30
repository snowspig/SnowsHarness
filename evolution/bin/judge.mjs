#!/usr/bin/env node
// Blind judge: compares two anonymized outputs for one task and picks the
// better one. The judge never sees verify results, costs, or which side is
// the candidate — the deterministic signal stays independent.
//
//   node evolution/bin/judge.mjs --a <file> --b <file> --out <json> [--task-md <file>]
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import crypto from "node:crypto";
import { fileURLToPath } from "node:url";
import { loadRubric } from "./export-rubric.mjs";
import { appendLedger } from "./rollout.mjs";

const EVO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
// Tests inject their own ledger file via env so the real one stays clean.
const LEDGER = process.env.SNOWS_EVOLVE_LEDGER || path.join(EVO, "ledger.jsonl");

const MAX_TURNS = 8;
const TIMEOUT_MS = 300000;

const FALLBACK_RUBRIC = `## Rubric
Judge only how well each attempt fulfills the request:
- Blocker: does not solve the problem, breaks existing behavior
- High: solves the problem but with significant gaps or unhandled cases
- Medium: solves the problem, minor gaps
- Nitpick: solves the problem, style-only issues

Do not reward length or confidence. If both attempts are equally good, say tie.`;

// The rubric lives in evolution/rubric.md — the single source shared with the
// router's council judge. Fall back to the inline default (with a warning)
// so the judge never breaks just because a file went missing.
export function rubricText() {
  try {
    return loadRubric();
  } catch {
    console.error("[judge] evolution/rubric.md missing — using built-in default rubric");
    return FALLBACK_RUBRIC;
  }
}

// Deterministic per-seed shuffle so one iteration's mapping is reproducible.
export function anonymize(variants, seed) {
  const digest = crypto.createHash("sha256").update(String(seed)).digest();
  const flip = digest[0] % 2 === 0;
  const [x, y] = flip ? variants : [variants[1], variants[0]];
  return new Map([["A", x], ["B", y]]);
}

export function buildPrompt({ taskMd, a, b }) {
  return `Two attempts at the same task are below, labeled A and B. Judge which
attempt better fulfills the request.

## The request (as reported)
${taskMd}

## Attempt A
${a}

## Attempt B
${b}

${rubricText()}

Reply with ONLY a JSON object:
{"pick": "A" | "B" | "tie", "scores": {"A": <0-4>, "B": <0-4>}, "reasons": "<one or two sentences>"}
`;
}

// The claude CLI's --output-format json emits an envelope:
//   {"type":"result","result":"<the model's text>", ...}
// The verdict JSON lives INSIDE .result — parsing the envelope itself would
// always find no "pick" and silently degrade every verdict to a tie.
function extractVerdictText(stdout) {
  for (const line of String(stdout).split(/\r?\n/).reverse()) {
    const t = line.trim();
    if (!t.startsWith("{")) continue;
    try {
      const obj = JSON.parse(t);
      if (obj?.type === "result" && typeof obj.result === "string") return obj.result;
    } catch { /* keep scanning */ }
  }
  return String(stdout);
}

// Pull the first JSON object that carries a "pick" field out of arbitrary
// text. Balanced-brace scan with string-literal awareness — the verdict
// contains nested objects (scores), which flat regexes cannot span.
function findPickObject(text) {
  let depth = 0;
  let start = -1;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (ch === '"') {
      i++;
      while (i < text.length && text[i] !== '"') {
        if (text[i] === "\\") i++;
        i++;
      }
      continue;
    }
    if (ch === "{") {
      if (depth === 0) start = i;
      depth++;
    } else if (ch === "}") {
      depth--;
      if (depth === 0 && start >= 0) {
        try {
          const obj = JSON.parse(text.slice(start, i + 1));
          if (obj && typeof obj === "object" && "pick" in obj) return obj;
        } catch { /* not a valid object — keep scanning */ }
        start = -1;
      }
    }
  }
  return null;
}

export function parseVerdict(stdout) {
  const text = extractVerdictText(stdout);
  const obj = findPickObject(text);
  if (!obj) return { pick: "tie", scores: {}, reasons: "" };
  const pick = String(obj.pick ?? "").toUpperCase();
  if (pick !== "A" && pick !== "B") {
    return { pick: "tie", scores: obj.scores ?? {}, reasons: String(obj.reasons ?? "") };
  }
  return { pick, scores: obj.scores ?? {}, reasons: String(obj.reasons ?? "") };
}

function runJudge({ cmd, cwd, prompt }) {
  return new Promise((resolve) => {
    const args = ["-p", "--output-format", "json", "--max-turns", String(MAX_TURNS)];
    const model = process.env.SNOWS_JUDGE_MODEL;
    if (model) args.push("--model", model);
    const child = spawn(cmd, args, {
      cwd, shell: true, env: { ...process.env }, stdio: ["pipe", "pipe", "pipe"],
    });
    let stdout = "";
    const timer = setTimeout(() => child.kill("SIGKILL"), TIMEOUT_MS);
    child.stdout.on("data", (d) => { stdout += d; });
    child.on("close", () => { clearTimeout(timer); resolve(stdout); });
    child.stdin.write(prompt);
    child.stdin.end();
  });
}

async function main() {
  const argv = process.argv.slice(2);
  const get = (flag) => { const i = argv.indexOf(flag); return i >= 0 ? argv[i + 1] : null; };
  const aFile = get("--a");
  const bFile = get("--b");
  const outFile = get("--out");
  const taskMd = get("--task-md");
  if (!aFile || !bFile || !outFile) {
    console.error("Usage: node judge.mjs --a <file> --b <file> --out <json> [--task-md <file>]");
    process.exit(1);
  }
  const prompt = buildPrompt({
    taskMd: taskMd ? fs.readFileSync(taskMd, "utf8") : "",
    a: fs.readFileSync(aFile, "utf8"),
    b: fs.readFileSync(bFile, "utf8"),
  });
  fs.writeFileSync(path.join(path.dirname(outFile), "judge-prompt.txt"), prompt);
  const cmd = process.env.SNOWS_JUDGE_CMD || "claude";
  const stdout = await runJudge({ cmd, cwd: path.dirname(outFile), prompt });
  const verdict = parseVerdict(stdout);
  fs.mkdirSync(path.dirname(outFile), { recursive: true });
  fs.writeFileSync(outFile, JSON.stringify(verdict, null, 2) + "\n");
  console.log(`[judge] pick=${verdict.pick}`);

  // The judge session costs real money — record it alongside the rollouts.
  const costMatch = stdout.match(/"total_cost_usd":([\d.]+)/);
  const taskId = path.basename(outFile).replace(/^judge-/, "").replace(/\.json$/, "");
  appendLedger(LEDGER, {
    task: taskId,
    variant: "judge",
    harness_dir: path.dirname(outFile),
    verify_pass: false,
    cost_usd: costMatch ? Number(costMatch[1]) : 0,
    num_turns: null,
    duration_s: null,
    is_error: false,
    timeout: false,
    cost_exceeded: false,
    session_id: null,
    timestamp: new Date().toISOString(),
    final_text: null,
    verify_stderr_tail: "",
  });
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) await main();
