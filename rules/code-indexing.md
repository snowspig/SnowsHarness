# Code Indexing

When `.snows-index/` exists, a pre-indexed knowledge graph is available.
Prefer it over grep/read for code exploration.

- `code_explore` — "how does X work" (definition + callers + callees in one call)
- `code_search` — locate a symbol
- `code_callers` — who calls X (edges are attributed to enclosing symbols)
- `code_impact` — blast radius before editing

Treat returned source as already read. If results look empty or stale,
run `node ~/.claude/hooks/code-index-init.js` to rebuild.

Why: one indexed query replaces many greps. Remove when native indexing ships.
