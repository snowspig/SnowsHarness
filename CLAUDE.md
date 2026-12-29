@AGENTS.md

# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

Shared project guidance (overview, layout, commands, architecture, collaboration principles) is imported from `AGENTS.md`. This file keeps only the Claude Code-specific parts.

## Deploying

**Windows (PowerShell):**

```powershell
.\deploy.ps1 -DryRun    # Preview what will change
.\deploy.ps1 -Force     # Deploy without prompts
```

**Linux/macOS (Bash):**

```bash
./deploy.sh --dry-run    # Preview what will change
./deploy.sh --force      # Deploy without prompts
```

The deploy script copies hooks, rules, commands, and agents into `~/.claude/`, then **merges** hook registrations into the existing `settings.json` (preserves env vars, permissions, and plugins). On Linux/macOS, `CLAUDE_CODE_USE_POWERSHELL_TOOL` is automatically set to `"0"`.

## Claude Harness Architecture

### Hooks (mechanical safety nets)

Node.js scripts triggered by Claude Code lifecycle events:

- **PreToolUse**: `action-guard` (warns on destructive ops), `config-protection` (warns on linter config weakening; blocks pure deletions only)
- **PostToolUse**: `secret-detect`, `output-size-warning`, `post-write-verify`, `track-written-files`, `suggest-compact`
- **SessionStart**: `session-start` (environment status, project detection, L0+L1 memory injection), `project-context`
- **Stop**: `batch-format` (runs prettier/ruff on modified files, project-gated)
- **SessionEnd**: `session-end` (telemetry)

Hook data flows:

- `track-written-files` → writes session-scoped temp file → `batch-format` reads it at Stop time
- `session-start` → writes `.session-health-cache.json` → `session-end` reads it
- `session-start` → auto-creates `MEMORY.md` + wing structure in `~/.claude/projects/<project>/memory/`
- `session-start` → injects L0 (identity.md) and L1 (MEMORY.md active context) into workspace briefing

### Memory Palace (persistent cross-session memory)

A 4-layer memory system inspired by [MemPalace](https://github.com/MemPalace/mempalace), integrated directly into the harness without external dependencies:

| Layer  | Content                               | Location            | Loaded                           |
| ------ | ------------------------------------- | ------------------- | -------------------------------- |
| **L0** | User identity, global preferences     | `identity.md`       | Every session start              |
| **L1** | Active context, ★ critical facts      | `MEMORY.md`         | Every session start              |
| **L2** | Wing-level facts, events, preferences | `wings/<wing>/*.md` | Keyword-matched at session start |
| **L3** | Full deep memory                      | All wing files      | On demand via `/memory`          |

Wings are topic-organized directories (e.g., `snowsrouter/`, `quant/`, `devops/`) with typed files: `facts.md`, `events.md`, `preferences.md`. Memory entries are written manually or via `/memory save`.

### Commands (on-demand workflows)

Slash commands loaded only when invoked: `/harness-check`, `/health-check`, `/review`, `/build-fix`, `/commit-push-pr`, `/context-audit`, `/plan-project`, `/memory`.

### Agents (specialized subagents)

Markdown agent definitions with YAML frontmatter (name, description, tools, model). Include general-purpose agents (planner, debugger, code-reviewer) and quant-specific agents (quant-coordinator, quant-data-analyst, quant-strategy-researcher, quant-risk-analyst). Quant agents respond in Chinese.

## Model Routing

Two-tier model architecture routed through SnowsRouter (deployed on OpenWrt at `192.168.8.1:8856`):

| Role                  | Model      | Config Location                 | Purpose                                              |
| --------------------- | ---------- | ------------------------------- | ---------------------------------------------------- |
| **Main conversation** | Classifier | `ANTHROPIC_MODEL: "Classifier"` | SnowsRouter classifies and assigns the optimal model |
| **Subagents**         | Classifier | `CLAUDE_CODE_SUBAGENT_MODEL`    | SnowsRouter assigns optimal model for each subagent  |
| **Fast mode**         | `glm-5.1`  | `ANTHROPIC_SMALL_FAST_MODEL`    | Quick operations, fast mode                          |

`ANTHROPIC_MODEL` must be `"Classifier"` — this triggers SnowsRouter's model classification at `ANTHROPIC_BASE_URL`. Do not change to `"auto"` or a specific model name, as both bypass the router.

For worker agents use the base name `glm`, not a versioned name: the actual version is set in SnowsRouter (`[versions.glm]`), so an upgrade needs no change here. A versioned alias such as `glm-5.1` goes through the classifier and is re-dispatched per prompt to whatever model it picks, and the literal `glm-5.4` is rejected by the deployed router (502).

**Orchestrator agents** (SnowsRouter assigns model):

- `quant-coordinator` — team lead, dispatches and synthesizes (`model: opus`)

**Worker agents** (`model: glm` — the router's base route, resolved upstream to GLM 5.4 on 2026-12-29):

- `planner`, `code-reviewer`, `debugger`, `test-runner`
- `docs-generator`, `build-error-resolver`, `security-reviewer`
- `quant-data-analyst`, `quant-strategy-researcher`, `quant-risk-analyst`

## Key Conventions

- Hooks read JSON from stdin and output warnings to stderr. Exit code 2 = block the operation, exit code 0 = allow.
- `settings.template.json` is the authoritative reference for hook registrations and config structure. The deploy script merges hooks from this template into the live `settings.json`.
- **Deploy merge limitation**: the merge logic adds new matchers but does not reconcile hooks _within_ an existing matcher. If template adds a hook to an existing matcher group, manually add it to the deployed `settings.json`.

## Cross-Platform Compatibility

All hooks are cross-platform Node.js. Path handling uses `os.homedir()` and forward-slash normalization throughout. The deploy scripts are platform-specific (`deploy.ps1` for Windows, `deploy.sh` for Linux/macOS) but produce equivalent results. The `settings.template.json` ships with `CLAUDE_CODE_USE_POWERSHELL_TOOL: "1"` (Windows default); the bash deploy script overrides this to `"0"` on Linux.

## Syncing Across Machines

**Windows:**

```powershell
git pull
.\deploy.ps1 -Force
```

**Linux/macOS:**

```bash
git pull
./deploy.sh --force
```

After deploy, verify with `/harness-check`.
