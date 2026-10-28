import { test } from "node:test";
import assert from "node:assert/strict";
import { deepMergeSettings } from "../../scripts/merge-settings.mjs";

const HOME = "/home/test";

const live = {
  env: { ANTHROPIC_API_KEY: "SECRET", CLAUDE_CODE_USE_POWERSHELL_TOOL: "0" },
  permissions: { allow: ["Bash(git status*)"] },
  hooks: {
    SessionStart: [{ matcher: "", hooks: [
      { type: "command", command: `node ${HOME}/.claude/hooks/session-start.js` },
    ]}],
    PreToolUse: [{ matcher: "Bash|Write|Edit", hooks: [
      { type: "command", command: `node ${HOME}/.claude/hooks/action-guard.js` },
    ]}],
  },
};

const template = {
  env: {
    ANTHROPIC_API_KEY: "TEMPLATE_PLACEHOLDER",
    NEW_VAR: "x",
    CLAUDE_CODE_USE_POWERSHELL_TOOL: "1",
  },
  permissions: { allow: ["Bash(git status*)", "Bash(ruff *)"] },
  hooks: {
    SessionStart: [{ matcher: "", hooks: [
      { type: "command", command: "node ~/.claude/hooks/session-start.js" }, // already there
      { type: "command", command: "node ~/.claude/hooks/code-index-init.js" }, // NEW in same matcher
    ]}],
    PreCompact: [{ matcher: "", hooks: [
      { type: "command", command: "node ~/.claude/hooks/x.js" }, // NEW event
    ]}],
  },
  mcpServers: {
    "snows-index": { command: "node", args: ["~/.claude/hooks/code-index-mcp.js"] },
  },
};

test("adds hook to existing matcher (the old blind spot)", () => {
  const out = deepMergeSettings(live, template, { homeDir: HOME, pshell: null });
  const ss = out.hooks.SessionStart[0].hooks.map((h) => h.command);
  assert.equal(ss.length, 2);
  assert.ok(ss.some((c) => c.includes("code-index-init")));
});

test("never overwrites live env secrets", () => {
  const out = deepMergeSettings(live, template, { homeDir: HOME, pshell: null });
  assert.equal(out.env.ANTHROPIC_API_KEY, "SECRET");
  assert.equal(out.env.NEW_VAR, "x");
});

test("pshell flag forces override", () => {
  const out = deepMergeSettings(live, template, { homeDir: HOME, pshell: "1" });
  assert.equal(out.env.CLAUDE_CODE_USE_POWERSHELL_TOOL, "1");
});

test("rewrites ~ to absolute home dir in hook commands", () => {
  const out = deepMergeSettings(live, template, { homeDir: HOME, pshell: null });
  for (const h of out.hooks.PreCompact[0].hooks) {
    assert.ok(h.command.startsWith(`node ${HOME}/.claude/`), h.command);
  }
});

test("adds new permission and new event, preserves existing", () => {
  const out = deepMergeSettings(live, template, { homeDir: HOME, pshell: null });
  assert.ok(out.permissions.allow.includes("Bash(ruff *)"));
  assert.equal(out.hooks.PreCompact.length, 1);
  assert.equal(out.hooks.PreToolUse[0].hooks.length, 1); // untouched
});

test("mcp server args get ~ expanded on first add", () => {
  const out = deepMergeSettings(live, template, { homeDir: HOME, pshell: null });
  assert.equal(out.mcpServers["snows-index"].args[0], `${HOME}/.claude/hooks/code-index-mcp.js`);
});

test("does not mutate inputs", () => {
  const liveCopy = JSON.parse(JSON.stringify(live));
  deepMergeSettings(live, template, { homeDir: HOME, pshell: null });
  assert.deepEqual(live, liveCopy);
});
