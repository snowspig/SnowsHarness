# SnowsHarness

[中文](#中文说明) | [English](#english)

---

<a id="english"></a>

A portable configuration harness for [Claude Code](https://claude.ai/code) — plus a self-evolution loop that improves it from measured evidence.

## Daily Use — just this

| When | What |
|---|---|
| Every day | Nothing. Deployed once, it works in every Claude Code session. |
| After changing hooks/rules, or after `git pull` | `.\deploy.ps1 -Force` (Windows) / `./deploy.sh --force` |
| Occasionally, to let it improve itself | `npm run evolve` — then review the branch it creates |

That's the whole workflow. Everything below is reference.

```bash
npm run evolve     # one improvement iteration (15-40 min, real API cost ~$7-15)
npm test           # check everything is healthy
```

- `evolve` runs real tasks against the current harness, finds what breaks, proposes a fix, and verifies it with an A/B comparison. If the evidence supports it, the change lands on a `evolution/<branch>` — **never straight to main**. Review with `git log <branch> -p`, merge if you like it.
- A rejected round is normal (a successful measurement), leaves no branch, and its artifacts stay in `evolution/runs/` for inspection.
- `npm run evolve:dry` runs the whole pipeline with mock sessions — zero API cost, for checking the plumbing.

### Deploy details

Deploy copies hooks/rules/commands/agents into `~/.claude/` and deep-merges hook registrations into `settings.json` (preserving your env vars and permissions). It refuses to deploy if quality gates fail.

```powershell
.\deploy.ps1 -DryRun          # preview
.\deploy.ps1 -Force           # deploy
.\deploy.ps1 -Force -PruneOrphans   # also remove deployed files the repo dropped
npm run verify:deploy         # confirm deployed == repo (hash level)
```

### Other agents (Codex, Grok Build, Antigravity)

The portable rules and skills can also be deployed to these agents:

```bash
npm run deploy:agents:dry   # preview
npm run deploy:agents       # deploy rules and skills
npm run verify:agents       # confirm deployed == repo (hash level)
```

Paths, MCP setup and what cannot be ported: [docs/multi-agent.md](docs/multi-agent.md).

### Model routing

Through SnowsRouter (on OpenWrt): `ANTHROPIC_MODEL=Classifier` routes every request intelligently; set `ANTHROPIC_BASE_URL` to your router endpoint.

---

## Reference

### The evolution loop, step by step

```
base probe      run each task with the current harness
                (fingerprint cache: unchanged harness+task ⇒ $0 reuse)
stage           copy ~/.claude into a scratch dir
propose         a Claude Code session reads the failures, edits the scratch
                harness, writes a proposal (what / why / generalization)
gates           candidate rules must fit the doc budget — else abandon early
candidate probe run the same tasks against the candidate
blind judge     an independent session compares anonymized outputs
                (order randomized; it never sees verify results or costs)
adopt           only if nothing regressed AND no judge preferred base
land            onto a branch, for human review
```

Tasks live in `evolution/tasks/` — each replays a real historical bug: checkout the pre-fix commit in a throwaway worktree, hide the acceptance tests, let the model work, then overlay the real tests and run them. Seed tasks: `sr-001` (SnowsRouter), `sh-001` (harness itself), `qb-001` (Quantbox). To add one, copy `evolution/tasks/_TEMPLATE/`.

### Quality gates

```bash
npm run gates:pre-commit   # secret scan + tests + rules doc budget + TODO ratchet + portable AGENTS.md
npm run hooks:install      # run those gates on every git commit and push
npm run settle:check       # final check of a worktree (T3 Code settle action)
npm run gates:release      # that + deployed == repo
```

The ratchet freezes `TODO`/`FIXME` counts and blocks only new ones (`scripts/baselines.json`; update deliberately with `--update-baseline`).

### Router integration

The evaluation rubric is one file (`evolution/rubric.md`), shared with SnowsRouter's council judge:

```bash
node evolution/bin/export-rubric.mjs   # JSON payload for PUT /admin/council
```

### Layout

```
hooks/  rules/  commands/  agents/   # the harness itself
evolution/                           # tasks, loop, adopted-changes library
scripts/                             # deploy verify, gates, ratchet
tests/                               # 101 tests, `npm test`
```

### Hooks

`action-guard`, `config-protection`, `secret-detect`, `output-size-warning`, `post-write-verify`, `track-written-files`, `suggest-compact`, `code-index-*`, `session-start`, `project-context`, `batch-format`, `session-end` — each has stdin-fixture tests; see `CLAUDE.md` for the full map.

## License

Private — for personal use.

---

<a id="中文说明"></a>

# 中文说明

SnowsHarness 是面向 [Claude Code](https://claude.ai/code) 的配置工具包 —— 外加一个基于实测证据自我改进的进化闭环。

## 日常使用 —— 就这三条

| 什么时候 | 做什么 |
|---|---|
| 平时 | **什么都不用做。** 部署一次，每次启动 Claude Code 自动生效 |
| 改了 hooks/rules，或 `git pull` 之后 | `.\deploy.ps1 -Force` |
| 偶尔，想让它自我改进时 | `npm run evolve` —— 跑完审一下它生成的分支 |

整个工作流就这些。下面全是参考材料。

```bash
npm run evolve     # 跑一轮自我改进（15-40 分钟，真实 API 成本约 $7-15）
npm test           # 检查一切健康
```

- `evolve` 用真实任务跑当前 harness，找出会出什么问题，提出修复，用 A/B 对比验证。证据支持就落到 `evolution/<分支>` —— **绝不直接进 main**。`git log <分支> -p` 看改动，满意再 merge。
- 被拒绝是正常的（一次成功的测量），不留分支，工件留在 `evolution/runs/` 里可查。
- `npm run evolve:dry` 用 mock 会话跑完整流程 —— 零 API 成本，检查管线用。

### 部署细节

部署把 hooks/rules/commands/agents 复制进 `~/.claude/`，并把钩子注册深合并进 `settings.json`（保留你的环境变量和权限）。质量门禁不过就拒绝部署。

```powershell
.\deploy.ps1 -DryRun          # 预览
.\deploy.ps1 -Force           # 部署
.\deploy.ps1 -Force -PruneOrphans   # 顺带删除仓库已移除的线上文件
npm run verify:deploy         # 确认线上 == 仓库（哈希级）
```

### 其他 agent（Codex、Grok Build、Antigravity）

可移植的规则和 skills 也可以部署给这些 agent：

```bash
npm run deploy:agents:dry   # 预览
npm run deploy:agents       # 部署规则和 skills
npm run verify:agents       # 确认线上 == 仓库（哈希级）
```

部署路径、MCP 接入方式和不可移植的部分见 [docs/multi-agent.md](docs/multi-agent.md)。

### 模型路由

走 SnowsRouter（OpenWrt 上）：`ANTHROPIC_MODEL=Classifier` 让每个请求智能选模型；`ANTHROPIC_BASE_URL` 指向路由器地址。

---

## 参考

### 进化闭环，一步步

```
base 探针      用当前 harness 跑每个任务
              （指纹缓存：harness+任务没变 ⇒ $0 复用）
组装候选       把 ~/.claude 复制到临时目录
提案          一个 Claude Code 会话读失败证据、改临时 harness、写提案
门禁          候选 rules 必须符合字数预算 —— 不过就提前弃案
候选探针       用候选 harness 跑同一批任务
盲选 judge    独立会话比较匿名化产出（顺序随机；看不到 verify 结果与成本）
采纳判定       仅当：无回退 且 没有 judge 明确偏好 base
落地          进分支，等人审
```

任务在 `evolution/tasks/` —— 每个任务重放一个真实历史 bug：在一次性 worktree 里检出修复前的 commit、藏起验收测试、让模型干活、再覆盖回真测试执行。种子任务：`sr-001`（SnowsRouter）、`sh-001`（harness 自己）、`qb-001`（Quantbox）。加任务：复制 `evolution/tasks/_TEMPLATE/`。

### 质量门禁

```bash
npm run gates:pre-commit   # 密钥扫描 + 测试 + rules 字数预算 + TODO 棘轮 + 可移植 AGENTS.md
npm run hooks:install      # 每次 git commit / git push 自动运行这些检查
npm run settle:check       # worktree 最终检查（T3 Code 的 settle 动作）
npm run gates:release      # 以上 + 线上 == 仓库
```

棘轮冻结 `TODO`/`FIXME` 计数，只拦新增（`scripts/baselines.json`；刻意收紧用 `--update-baseline`）。

### 路由器集成

评审标准只有一份（`evolution/rubric.md`），与 SnowsRouter 的 council judge 共用：

```bash
node evolution/bin/export-rubric.mjs   # PUT /admin/council 的 JSON payload
```

### 目录

```
hooks/  rules/  commands/  agents/   # harness 本体
evolution/                           # 任务集、闭环、已采纳改动库
scripts/                             # 部署校验、门禁、棘轮
tests/                               # 101 个测试，npm test
```

### 钩子

`action-guard`、`config-protection`、`secret-detect`、`output-size-warning`、`post-write-verify`、`track-written-files`、`suggest-compact`、`code-index-*`、`session-start`、`project-context`、`batch-format`、`session-end` —— 每个都有 stdin fixture 测试；完整清单见 `CLAUDE.md`。

## 许可

私有 —— 仅供个人使用。
