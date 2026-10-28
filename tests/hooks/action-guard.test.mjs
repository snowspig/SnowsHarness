import { test } from "node:test";
import assert from "node:assert/strict";
import { runHook } from "../helpers/run-hook.mjs";

const bash = (command) => runHook("hooks/action-guard.js", {
  tool_name: "Bash", tool_input: { command },
});
const write = (file_path, content = "x") => runHook("hooks/action-guard.js", {
  tool_name: "Write", tool_input: { file_path, content },
});
const edit = (file_path, new_string = "x") => runHook("hooks/action-guard.js", {
  tool_name: "Edit", tool_input: { file_path, old_string: "old", new_string },
});

test("warns on rm -rf and rm -fr (any flag order)", () => {
  assert.match(bash("rm -rf /tmp/x").stderr, /destructive/i);
  assert.match(bash("rm -fr /tmp/x").stderr, /destructive/i);
});

test("does not warn on benign commands", () => {
  for (const cmd of ["git status", "rm file.txt", "npm test", "git push origin main",
    "grep -rn 'reset --hard' docs/"]) {
    assert.equal(bash(cmd).stderr, "", `should not warn: ${cmd}`);
  }
});

test("curl flag is not treated as URL; real URL allowed-listed", () => {
  assert.equal(bash("curl -s https://api.github.com/x").stderr, "");
});

test("unknown curl host still warns", () => {
  assert.match(bash("curl -s https://random-host-xyz.example/file").stderr, /network/i);
});

test("tokenizer.py does not trip token pattern", () => {
  assert.equal(write("src/tokenizer.py").stderr, "");
});

test("credential-shaped filenames still warn", () => {
  assert.match(write(".env.local").stderr, /sensitive/i);
  assert.match(write("secrets/prod.token").stderr, /sensitive/i);
  assert.match(write("id_rsa").stderr, /sensitive/i);
});

test("Edit to a sensitive file warns (not just Write)", () => {
  assert.match(edit(".env").stderr, /sensitive/i);
});
