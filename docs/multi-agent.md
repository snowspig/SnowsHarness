# 多 Agent 部署（Codex / Grok Build / Antigravity）

SnowsHarness 的 Claude Code 部署仍由 `deploy.ps1` / `deploy.sh` 负责。本文件说明如何把可移植的部分（规则和 skills）部署给其他 agent，以及哪些部分不能移植。

```bash
npm run deploy:agents:dry  # 预览，不写任何文件
npm run deploy:agents      # 部署
npm run verify:agents      # 按哈希确认已部署文件 == 源文件
```

追加参数用 `--`，例如 `npm run deploy:agents -- --target codex,grok --prune`。

## 工作方式

- **规则**：`scripts/build-agents-md.mjs` 按 `portable/manifest.json` 从 `rules/` 生成 `dist/AGENTS.md`。`rules/` 仍是唯一来源，进化闭环修改 `rules/` 后重新部署即可。
- **Skills**：源文件在仓库根 `skills/<name>/SKILL.md`，一份源文件部署到多个 agent。
- **所有权**：已部署文件和哈希记录在 `~/.snows-harness/agents-manifest.json`。目标文件不属于本部署器或被用户改过时，先备份为 `<file>.bak-<timestamp>` 再覆盖。
- **清理**：`--prune` 只删除清单中记录、且源文件已删除的 skill 文件。用户改过的文件会保留并提示。
- **测试隔离**：环境变量 `SNOWS_AGENTS_HOME` 可替换用户主目录。

部署器不会写 `~/.claude/`，也不会写任何 MCP 配置。

## 已核实的部署路径

| Agent | 全局规则 | 全局 skills |
|---|---|---|
| Codex | `~/.codex/AGENTS.md` | `~/.agents/skills/` |
| Grok Build（Cursor 系） | 无文件入口，需要手动粘贴到 User Rules | `~/.agents/skills/`（与 Codex 共用） |
| Antigravity | `~/.gemini/AGENTS.md` | `~/.gemini/config/skills/` |

### Codex

- Skills 的用户级位置是 `$HOME/.agents/skills`：https://learn.chatgpt.com/docs/build-skills
- 全局规则是 Codex home 下的 `AGENTS.md`，默认 `~/.codex/AGENTS.md`：https://learn.chatgpt.com/docs/agent-configuration/agents-md
- `~/.codex/AGENTS.override.md` 会优先于 `AGENTS.md`；设置了 `CODEX_HOME` 时 Codex 会去该目录读取。遇到这两种情况部署器会给出警告。
- Codex CLI 0.176.0 起，初始 skill 列表默认只显示名称和位置，描述不再进入初始提示。必要时用 `$skill-name` 显式调用，或在 `config.toml` 的 `[features]` 中设置 `omit_skill_descriptions = false`。

### Grok Build

- 用户级 skills 目录有 `~/.agents/skills/` 和 `~/.cursor/skills/`。官方文档说明只有 `~/.agents/skills/` 同时被 Agents Window 和 Terminal UI 读取：https://docs.grok.com/build/agents-window/skills
- 因此 Grok Build 与 Codex 共用 `~/.agents/skills/`，部署器只写一份，避免每个 skill 重复出现。
- 全局规则通过 Customize → Rules 中的 User Rules 设置，没有对应的配置文件：https://docs.grok.com/build/agents-window/rules
- 需要手动把 `dist/AGENTS.md` 的内容粘贴到 User Rules。以后 `rules/` 有改动，需要重新运行 `npm run build:agents-md` 并再次粘贴。
- User Rules 保存在 Grok Build 账号或应用设置中。通过 T3 Code 使用时，请确认会话确实加载了这些规则。

### Antigravity

- 本机内置文档（随 agy 附带）：`agy-customizations/SKILL.md`、`agy-customizations/docs/rules.md`、`agy-customizations/docs/skills.md`，位于 T3 的 Antigravity provider 目录下 `antigravity-acp/builtin/skills/agy-customizations/`。同级的 `migrate-workflows/SKILL.md` 明确给出全局 skill 路径 `~/.gemini/config/skills/<name>/SKILL.md`。
- 全局规则位置：https://antigravity.google/docs/rules/
- 完整路径表：https://antigravity.google/docs/customization-discovery/
- Skills：https://antigravity.google/docs/skills/
- 选择 `~/.gemini/AGENTS.md` 而不是 `~/.gemini/config/AGENTS.md`，原因是前者被 Antigravity App、CLI、IDE 共同加载，并且 T3 Code 在启动 Antigravity 时只会把 `~/.gemini/AGENTS.md` 和 `~/.gemini/GEMINI.md` 带入它的私有 profile（来源：https://github.com/pingdotgg/t3code/blob/main/apps/server/src/provider/antigravityAuthSupport.ts）。T3 Code 同样会把 `~/.gemini/config/skills` 接入该 profile。
- 单个规则文件上限 24,000 bytes；生成结果超过该值时部署会被拒绝。

## 兼容矩阵

| 能力 | Claude Code | Codex | Grok Build | Antigravity | 本仓库的处理 |
|---|---|---|---|---|---|
| 项目规则 | `CLAUDE.md` | `AGENTS.md` | `AGENTS.md`、`.cursor/rules/*.mdc` | `AGENTS.md`、`GEMINI.md`、`.agents/rules/*.md` | 仓库根 `AGENTS.md` 放共享内容，`CLAUDE.md` 用 `@AGENTS.md` 引入 |
| 全局规则 | `~/.claude/rules/` | `~/.codex/AGENTS.md` | User Rules（界面设置） | `~/.gemini/AGENTS.md` | Claude 由 `deploy.ps1` 部署；Codex 和 Antigravity 由 `deploy-agents` 部署生成的 `dist/AGENTS.md`；Grok 手动粘贴 |
| Skills | `~/.claude/skills/` | `~/.agents/skills/` | `~/.agents/skills/`、`~/.cursor/skills/` | `~/.gemini/config/skills/` | `skills/` 部署到后三者；Claude 部署不变 |
| MCP | `mcpServers` | `config.toml` 中的 `mcp_servers` | `.cursor/mcp.json` | `~/.gemini/config/mcp_config.json` | 不写各 agent 配置，统一由 T3 Code 注入 |
| Hooks | `settings.json` 中注册 | `~/.codex/hooks.json` | `~/.cursor/hooks.json`、`.cursor/hooks.json` | `.agents/hooks.json`、`~/.gemini/config/hooks.json` | 仅 Claude；其余见下文后续候选 |
| Permissions | `settings.json` 的 `permissions` | 审批与沙箱设置 | `~/.cursor/permissions.json` | App 设置或 CLI 的 `settings.json` | 不移植，各 agent 自行配置；在 T3 Code 中由线程的权限模式控制 |
| Subagents | `.claude/agents/*.md` | `.codex/agents/*.toml` | `.cursor/agents/*.md` | `.agents/agents/*.md` | 本轮不转换，`agents/*.md` 仍只用于 Claude |

来源：

| Agent | 文档 |
|---|---|
| Claude Code | [规则](https://code.claude.com/docs/en/memory)、[skills](https://code.claude.com/docs/en/skills)、[MCP](https://code.claude.com/docs/en/mcp)、[hooks](https://code.claude.com/docs/en/hooks)、[permissions](https://code.claude.com/docs/en/permissions)、[subagents](https://code.claude.com/docs/en/sub-agents) |
| Codex | [规则](https://learn.chatgpt.com/docs/agent-configuration/agents-md)、[skills](https://learn.chatgpt.com/docs/build-skills)、[MCP](https://learn.chatgpt.com/docs/extend/mcp)、[hooks](https://learn.chatgpt.com/docs/hooks)、[permissions](https://learn.chatgpt.com/docs/agent-approvals-security)、[subagents](https://learn.chatgpt.com/docs/agent-configuration/subagents) |
| Grok Build | [规则](https://docs.grok.com/build/agents-window/rules)、[skills](https://docs.grok.com/build/agents-window/skills)、[MCP](https://docs.grok.com/build/agents-window/mcp)、[hooks](https://docs.grok.com/build/agents-window/hooks)、[permissions](https://docs.grok.com/build/agents-window/reference/permissions)、[subagents](https://docs.grok.com/build/agents-window/subagents) |
| Antigravity | [规则](https://antigravity.google/docs/rules/)、[skills](https://antigravity.google/docs/skills/)、[MCP](https://antigravity.google/docs/mcp/)、[hooks](https://antigravity.google/docs/hooks/)、[permissions](https://antigravity.google/docs/permissions/)、[subagents](https://antigravity.google/docs/subagents/) |

## MCP

MCP 统一由 T3 Code 注入，本仓库不为任何其他 agent 写 MCP 配置。在 T3 Code 的 **Settings → Tools** 中添加 code-index：

| 参数 | 值 |
|---|---|
| name | `snows-index` |
| transport | stdio |
| command | `node` |
| args | `D:/Quant/SnowsHarness/hooks/code-index-mcp.js`（换机器时改为仓库中该文件的绝对路径） |
| cwd | 无需设置。T3 的 MCP 配置没有 cwd 字段，服务随会话在项目目录中启动；code-index 会从当前工作目录向上查找 `.snows-index/` |
| env | 无。调试时可加 `SNOWS_INDEX_DEBUG=1` |

等价的 JSON 表示（仅供参考，不要写进各 agent 的配置文件）：

```json
{
  "command": "node",
  "args": ["D:/Quant/SnowsHarness/hooks/code-index-mcp.js"],
  "env": {}
}
```

使用前需要知道两点：

- `hooks/code-index-mcp.js` 依赖同级的 `hooks/code-index/` 目录，所以要指向仓库里的原位置。需要 Node.js 22.5 及以上。
- 索引由 Claude Code 的 hooks 构建。其他 agent 使用前，先在目标项目根目录执行 `'{}' | node D:/Quant/SnowsHarness/hooks/code-index-init.js` 建立或更新索引。

如果某个 agent 启动 MCP 时工作目录不在项目内，可以只在该项目下单独配置一个按项目生效的 server，并用 `node -e` 先切换目录：

```json
{
  "command": "node",
  "args": ["-e", "process.chdir('D:/path/to/project'); require('D:/Quant/SnowsHarness/hooks/code-index-mcp.js')"]
}
```

Claude Code 会话已经通过 `settings.template.json` 加载 `snows-index`。如果在 T3 中全局添加同名 server，可以在不需要的项目里关闭其中一个，避免重复。

## Hooks 与 Permissions

`hooks/` 下的脚本按 Claude Code 的事件名、stdin 载荷和退出码约定编写，不能直接搬到其他 agent。权限配置的格式和语义也各不相同，同样不移植。

各 agent 都有自己的 hooks 机制：

- Antigravity：工作区 `.agents/hooks.json`，全局 `~/.gemini/config/hooks.json`（T3 Code 使用私有 profile，不会带入全局 hooks）。
- Grok Build：`.cursor/hooks.json` 或 `~/.cursor/hooks.json`。
- Codex：`~/.codex/hooks.json`。

`action-guard` 和 `secret-detect` 是后续移植候选，移植时需要适配各自的工具名、载荷格式和返回格式。

## Skills 来源

- 从 `zcode-plugin/skills/` 复制：`code-review-checklist`、`memory-palace`、`performance-guidelines`、`testing-guidelines`。原目录保留。
- 从 `commands/` 转换：`review-changes`（原 `review`，改名以避开 Grok Build 内置的 `/review`）、`build-fix`、`plan-project`、`commit-push-pr`、`health-check`。
- 未转换：`harness-check`、`context-audit`、`memory`、`index`，它们依赖 `~/.claude/` 或 Claude Code hooks。

## 后续事项

- `zcode-plugin/skills` 与 `skills/` 去重，改为由构建复制。
- `skills/memory-palace` 仍是 ZCode 版本的说明和路径，需要改成通用写法。
- 清理 `rules/common/collaboration.md` 中的 Claude 专属措辞（`CLAUDE.md`、`.claude/plan.md`、`/compact`、`/plan-project`），或在生成时做映射。
- `agents/*.md` 转换为各 agent 的 subagent 格式。
- `action-guard` / `secret-detect` 移植到 Antigravity / Cursor hooks。
- MCP 接入 T3 后，考虑把 `rules/code-indexing.md` 加入 portable manifest。
- 把多 agent 部署接入 `gates:release`。
