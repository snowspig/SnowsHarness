---
description: Verify the deployed harness matches the repo and actually works
allowed-tools: Bash, Read
---

# /harness-check

Run each step in the repo root; report a table of PASS/FAIL with the actual
output. A check that "looks fine" without executing is not a check.

## Steps

1. **Hook test suite**
   `npm test` — every hook has stdin-fixture tests. PASS = exit 0.

2. **Deployed state matches repo**
   `node scripts/verify-deploy.mjs` — asserts live `~/.claude/settings.json`
   contains every template hook command and that deployed hook files hash-match
   their repo counterparts. PASS = "[verify-deploy] OK". Orphan warnings are
   informational: they mean a file exists in `~/.claude/hooks/` that no longer
   exists in the repo — delete it manually if unused.

3. **Rules within budget**
   `node scripts/verify-doc-budgets.mjs` — rules load in EVERY session, so
   bloat is a permanent tax. PASS = all lines "ok".

4. **Code index liveness** (only if this project has `.snows-index/`)
   ```
   node -e "const {DatabaseSync}=require('node:sqlite');const db=new DatabaseSync('.snows-index/index.db');const s=db.prepare('SELECT count(*) c FROM edges').get();console.log('edges:',s.c);process.exit(s.c>0?0:1)"
   ```
   PASS requires `edges > 0` — an empty call graph means the index never
   populated; rebuild with `node ~/.claude/hooks/code-index-init.js`.

5. **Session hook smoke**
   ```
   '{}' | node hooks/session-start.js
   ```
   PASS = exit 0, prints "=== Session Start ===" within 3 seconds.

## Reporting

| Check | Result | Evidence |
|---|---|---|
| hook tests | PASS/FAIL | pass/fail counts |
| deployed == repo | PASS/FAIL | verify-deploy output |
| doc budgets | PASS/FAIL | over-budget files |
| code index | PASS/FAIL/SKIP | edge count |
| session start | PASS/FAIL | elapsed time |

On failure, print the failing command's output verbatim plus the fix command
(e.g. "run `.\deploy.ps1 -Force`" for a stale deploy).
