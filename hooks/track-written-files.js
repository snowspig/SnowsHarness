/**
 * Written File Tracker (PostToolUse)
 *
 * Tracks files written/edited during a session for batch-format.js
 * to process at Stop. Companion hook — do not use standalone.
 *
 * Tracker files are session-scoped so concurrent sessions never mix
 * each other's files.
 */

const fs = require("fs");
const os = require("os");
const path = require("path");

// Session id: stdin field, then env fallback, then shared "default".
function getSessionId(input) {
  return String(
    input?.session_id || process.env.CLAUDE_CODE_SESSION_ID || "default",
  ).replace(/[^a-zA-Z0-9_-]/g, "_");
}

const trackerFileFor = (sid) =>
  path.join(os.tmpdir(), `claude-written-${sid}.json`);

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

  if (!["Write", "Edit"].includes(toolInput.tool_name)) return;

  const filePath = toolInput.tool_input?.file_path || "";
  if (!filePath) return;

  const trackerFile = trackerFileFor(getSessionId(toolInput));

  let files = [];
  try {
    files = JSON.parse(fs.readFileSync(trackerFile, "utf8"));
  } catch {
    /* first write */
  }

  if (!files.includes(filePath)) {
    files.push(filePath);
  }

  try {
    fs.writeFileSync(trackerFile, JSON.stringify(files));
  } catch {
    /* silently fail */
  }
}

main();
