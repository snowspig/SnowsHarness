#!/usr/bin/env node
// Deep-merges hook registrations from settings.template.json into a live
// settings.json. Semantics:
//   - hook events / matchers present in template but not live: added wholesale
//   - within an existing matcher: hook commands present in template but not
//     live are appended (deep merge — the old deploy scripts only compared
//     matchers, so new hooks silently never shipped)
//   - "~/" inside hook commands and mcp server args is rewritten to the
//     absolute home dir (Windows shells do not expand ~)
//   - env vars, permissions.allow, mcpServers entries are additive;
//     existing live values are never overwritten
//   - CLAUDE_CODE_USE_POWERSHELL_TOOL forced when --pshell=<0|1> is passed
//
// Usage: node scripts/merge-settings.mjs <live.json> <template.json> <out.json> [--pshell=1]
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

// "~" expansion for hook commands and mcp args (forward-slash home).
// Handles "~/" anywhere in the string, e.g. "node ~/.claude/hooks/x.js".
const makeExpand = (homeDir) => (s) =>
  typeof s === "string" ? s.split("~/").join(homeDir.replace(/\\/g, "/") + "/") : s;

// Event level: add missing events wholesale.
function mergeHooks(out, templateHooks, expand) {
  for (const [event, tEntries] of Object.entries(templateHooks ?? {})) {
    if (!out.hooks[event]) {
      out.hooks[event] = structuredClone(tEntries);
      continue;
    }
    mergeMatchers(out.hooks[event], tEntries, expand);
  }
}

// Matcher level: add missing matchers, then merge within existing ones.
function mergeMatchers(existingEntries, tEntries, expand) {
  for (const tEntry of tEntries) {
    const existing = existingEntries.find((e) => e.matcher === tEntry.matcher);
    if (!existing) {
      existingEntries.push(structuredClone(tEntry));
      continue;
    }
    // Command level — the fix for the old blind spot. Compare canonical
    // (home-expanded) forms so "node ~/.claude/hooks/x.js" and
    // "node /home/me/.claude/hooks/x.js" count as the same hook.
    const have = new Set((existing.hooks ?? []).map((h) => expand(h.command)));
    for (const tHook of tEntry.hooks ?? []) {
      if (!have.has(expand(tHook.command))) existing.hooks.push(structuredClone(tHook));
    }
  }
}

function mergeEnv(out, templateEnv, pshell) {
  for (const [k, v] of Object.entries(templateEnv ?? {})) {
    if (!(k in out.env)) out.env[k] = v;
  }
  if (pshell !== null && pshell !== undefined) {
    out.env.CLAUDE_CODE_USE_POWERSHELL_TOOL = pshell;
  }
}

function mergePermissions(out, templatePermissions) {
  out.permissions.allow ??= [];
  const have = new Set(out.permissions.allow);
  for (const p of templatePermissions?.allow ?? []) {
    if (!have.has(p)) out.permissions.allow.push(p);
  }
}

function mergeMcpServers(out, templateServers, expand) {
  for (const [name, cfg] of Object.entries(templateServers ?? {})) {
    if (out.mcpServers[name]) continue;
    out.mcpServers[name] = structuredClone(cfg);
    if (Array.isArray(out.mcpServers[name].args)) {
      out.mcpServers[name].args = out.mcpServers[name].args.map(expand);
    }
  }
}

export function deepMergeSettings(
  live,
  template,
  { homeDir = os.homedir(), pshell = null } = {},
) {
  const out = JSON.parse(JSON.stringify(live));
  const expand = makeExpand(homeDir);

  out.hooks ??= {};
  mergeHooks(out, template.hooks, expand);

  out.env ??= {};
  mergeEnv(out, template.env, pshell);

  out.permissions ??= {};
  mergePermissions(out, template.permissions);

  out.mcpServers ??= {};
  mergeMcpServers(out, template.mcpServers, expand);

  // Expand ~ in every hook command, everywhere (live entries may still use ~).
  for (const entries of Object.values(out.hooks)) {
    for (const entry of entries) {
      for (const h of entry.hooks ?? []) h.command = expand(h.command);
    }
  }
  return out;
}

// CLI entry point
const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const [livePath, tmplPath, outPath, pshellFlag] = process.argv.slice(2);
  if (!livePath || !tmplPath || !outPath) {
    console.error("Usage: node merge-settings.mjs <live.json> <template.json> <out.json> [--pshell=1]");
    process.exit(1);
  }
  const pshell = pshellFlag?.match(/--pshell=(\d)/)?.[1] ?? null;
  const merged = deepMergeSettings(
    JSON.parse(fs.readFileSync(livePath, "utf8")),
    JSON.parse(fs.readFileSync(tmplPath, "utf8")),
    { pshell },
  );
  fs.mkdirSync(path.dirname(path.resolve(outPath)), { recursive: true });
  fs.writeFileSync(outPath, JSON.stringify(merged, null, 2) + "\n");
  console.log(`[merge] wrote ${outPath}`);
}
