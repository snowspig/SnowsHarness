/**
 * Suggest Compact Hook (PostToolUse)
 *
 * Tracks tool call count via a temp file and suggests /compact
 * at logical boundaries after 80+ calls.
 *
 * Never interrupts mid-task — only outputs a suggestion.
 *
 * Remove when: Claude Code's built-in compaction becomes fully automatic.
 */

const fs = require("fs");
const os = require("os");
const path = require("path");

const CALL_THRESHOLD = Number(process.env.SNOWS_COMPACT_THRESHOLD) || 80;

// Session id: stdin field, then env fallback, then shared "default".
function getSessionId(input) {
  return String(
    input?.session_id || process.env.CLAUDE_CODE_SESSION_ID || "default",
  ).replace(/[^a-zA-Z0-9_-]/g, "_");
}

const counterFileFor = (sid) =>
  path.join(os.tmpdir(), `claude-tool-counter-${sid}.json`);

function readCounter(sid) {
  try {
    return JSON.parse(fs.readFileSync(counterFileFor(sid), "utf8"));
  } catch {
    return { count: 0, suggested: false };
  }
}

function writeCounter(sid, data) {
  try {
    fs.writeFileSync(counterFileFor(sid), JSON.stringify(data));
  } catch {
    // Silently fail — this is non-critical
  }
}

function main() {
  let input = "";
  try {
    input = fs.readFileSync(0, "utf8");
  } catch {
    return;
  }

  let toolInput;
  try {
    toolInput = JSON.parse(input);
  } catch {
    return;
  }

  const sid = getSessionId(toolInput);
  const counter = readCounter(sid);

  counter.count++;

  if (counter.count >= CALL_THRESHOLD && !counter.suggested) {
    counter.suggested = true;
    writeCounter(sid, counter);
    console.error(
      `\n[COMPACT SUGGESTION] ${counter.count} tool calls in this session.`,
    );
    console.error(
      "Consider running /compact at the next natural break (after commit, test pass, etc.).",
    );
    console.error("This will free context window space for continued work.\n");
    return;
  }

  writeCounter(sid, counter);
}

main();
