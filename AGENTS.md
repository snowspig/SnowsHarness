# AGENTS.md

This file provides guidance to any coding agent working with code in this repository. Claude Code-specific details live in `CLAUDE.md`, which imports this file.

## What This Is

SnowsHarness is a **Claude Code configuration harness** — a portable, deployable set of rules, hooks, commands, and agents that enhances Claude Code's behavior. It deploys to `~/.claude/` via platform-specific deploy scripts.

**Do not commit `settings.json`** — it contains API keys. Use `settings.template.json` as the reference.

## Repository Layout

```
rules/       # behavioral guidance; the single source of truth for rules
hooks/       # Claude Code lifecycle hooks and MCP servers (Node.js)
commands/    # Claude Code slash commands
agents/      # Claude Code subagent definitions
evolution/   # self-improvement loop, tasks, adopted-changes library
scripts/     # verification, quality gates, ratchet, deploy helpers
githooks/    # git pre-commit and pre-push hooks that apply to every agent
tests/       # node:test suites
skills/      # portable skills (SKILL.md), deployed to the other agents
portable/    # manifest of rules/ files used for the portable global AGENTS.md
dist/        # generated portable AGENTS.md (not committed)
```

## Commands

```bash
npm test                   # run the test suite
npm run gates:pre-commit   # secret scan + tests + rules doc budget + TODO ratchet + portable AGENTS.md
npm run gates:release      # that + deployed Claude config == repo
npm run verify:docs        # rules char budget only
npm run hooks:install      # run the gates on git commit and git push (once per clone)
npm run settle:check       # final check of a worktree's committed and uncommitted work
```

Other agents (Codex, Antigravity, Grok Build) get the portable rules and skills from a separate deployer:

```bash
npm run deploy:agents:dry  # preview
npm run deploy:agents      # deploy dist/AGENTS.md and skills/
npm run verify:agents      # deployed files == sources
```

See `docs/multi-agent.md` for target paths, MCP setup and portability limits.

## Architecture

Four layers, each with different token costs:

| Layer        | Location        | Loaded                     | Token Cost      |
| ------------ | --------------- | -------------------------- | --------------- |
| **Rules**    | `rules/*.md`    | Always in context          | ~12.5 KB resident |
| **Hooks**    | `hooks/*.js`    | On trigger                 | Zero resident   |
| **Commands** | `commands/*.md` | On invocation (`/command`) | Zero resident   |
| **Agents**   | `agents/*.md`   | On dispatch                | Zero resident   |

### Rules (behavioral guidance)

Global markdown rules loaded into every session. Cover coding style, git workflow, testing, collaboration, file organization, code review standards, and a memory palace pointer. Located in `rules/common/`, `rules/frontend/`, `rules/python/`.

### Component Cost Ledger

| Component | Resident Cost | Exists Because | Remove When |
|---|---|---|---|
| `rules/*.md` (~12.5KB) | every session | models drift on style/testing/git discipline | native policy config ships |
| memory-palace pointer | every session | cross-session memory protocol | native memory system |
| hooks | on trigger only | mechanical guards models rationalize around | n/a (event-driven) |
| commands, agents | on invoke/dispatch only | zero resident cost | unused for 2 quarters |

Budgets are enforced: `npm run verify:docs` fails when rules exceed their per-file or total char budget — cut content, don't raise the cap.

## Key Conventions

- Every component should document **why it exists** and **when it should be removed** (see `rules/harness-quality.md`).
- Review the harness every 3 months or after major model upgrades — remove components that no longer provide value.

## Collaboration Principles

- Start from the original requirement and root problem, not from conventions or templates.
- Do not assume the user knows exactly what they want — when motivation or goal is unclear, stop and discuss.
- When the goal is clear but the chosen path is suboptimal, say so directly and suggest a better approach.
- Always trace issues to root cause; never paper over problems, but match rigor to context.
- Every decision must answer "why".
- Output only what changes decisions; cut everything else.

## Reference Materials

- `docs/superpowers/` — superpowers plugin skill definitions
- `references/` — external harness engineering references and pattern libraries
