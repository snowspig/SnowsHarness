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
- **措辞替换**：manifest 中的 `rewrites` 只改写生成结果里的 Claude 专属措辞（如 `CLAUDE.md` → `AGENTS.md`），`rules/` 原文不变。进化闭环改掉原文后，对应的替换会自然失效，由 `tests/scripts/build-agents-md.test.mjs` 检查生成结果里是否又出现 Claude 专属词。
- **Skills**：源文件在仓库根 `skills/<name>/SKILL.md`，一份源文件部署到多个 agent。
- **所有权**：已部署文件和哈希记录在 `~/.snows-harness/agents-manifest.json`。目标文件不属于本部署器或被用户改过时，先备份为 `<file>.bak-<timestamp>` 再覆盖。
- **清理**：`--prune` 只删除清单中记录、且源文件已删除的 skill 文件。用户改过的文件会保留并提示。
- **测试隔离**：环境变量 `SNOWS_AGENTS_HOME` 可替换用户主目录。

部署器不会写 `~/.claude/`，也不会写任何 MCP 配置。

## 已核实的部署路径

| Agent | 全局规则 | 全局 skills |
|---|---|---|
| Codex | `~/.codex/AGENTS.md` | `~/.agents/skills/` |
| Grok Build（Cursor 系） | 本地插件 `~/.cursor/plugins/local/snows-harness/rules/snows-harness.mdc` | `~/.agents/skills/`（与 Codex 共用） |
| Antigravity | `~/.gemini/AGENTS.md` | `~/.gemini/config/skills/` |

### Codex

- Skills 的用户级位置是 `$HOME/.agents/skills`：https://learn.chatgpt.com/docs/build-skills
- 全局规则是 Codex home 下的 `AGENTS.md`，默认 `~/.codex/AGENTS.md`：https://learn.chatgpt.com/docs/agent-configuration/agents-md
- `~/.codex/AGENTS.override.md` 会优先于 `AGENTS.md`；设置了 `CODEX_HOME` 时 Codex 会去该目录读取。遇到这两种情况部署器会给出警告。
- Codex CLI 0.176.0 起，初始 skill 列表默认只显示名称和位置，描述不再进入初始提示。必要时用 `$skill-name` 显式调用，或在 `config.toml` 的 `[features]` 中设置 `omit_skill_descriptions = false`。

### Grok Build

- 用户级 skills 目录有 `~/.agents/skills/` 和 `~/.cursor/skills/`。官方文档说明只有 `~/.agents/skills/` 同时被 Agents Window 和 Terminal UI 读取：https://docs.grok.com/build/agents-window/skills
- 因此 Grok Build 与 Codex 共用 `~/.agents/skills/`，部署器只写一份，避免每个 skill 重复出现。
- User Rules 保存在 Customize → Rules 中，没有可写的配置文件：https://docs.grok.com/build/agents-window/rules
- 部署器改为写入本地插件 `~/.cursor/plugins/local/snows-harness/`，其中 `.cursor-plugin/plugin.json` 声明 `rules/snows-harness.mdc`。该规则设置了 `alwaysApply: true`，正文就是 `dist/AGENTS.md`：https://docs.grok.com/build/agents-window/plugins
- T3 Code 启动 Grok Build 时启用了 `plugins` 配置来源，内置的 Cursor SDK 会把这条规则作为全局规则加载。插件必须是真实文件，指向插件目录之外的符号链接会被跳过。
- 本地插件在编辑器、旧版 CLI（`cursor-agent`）和 T3 Code 的 Cursor 运行时中加载。新开的会话才会读到更新。Grok Build Terminal UI（`grok`，使用 `~/.grok/plugins/`）和托管的 Cloud Agents 不读取这个目录。Enterprise 管理员也可以关闭本地插件导入。
- 如果之前已经把同样的内容粘贴进 User Rules，请删掉那一份，避免规则重复。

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
| 全局规则 | `~/.claude/rules/` | `~/.codex/AGENTS.md` | User Rules（界面设置）或本地插件规则 | `~/.gemini/AGENTS.md` | Claude 由 `deploy.ps1` 部署；其余三者由 `deploy-agents` 部署生成的 `dist/AGENTS.md`，Grok Build 以本地插件规则的形式写入 |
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

MCP 统一由 T3 Code 注入，本仓库不为任何其他 agent 写 MCP 配置。在 T3 Code 的 **Settings → Tools** 中添加以下两个 server。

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

由 T3 Code 启动的 Claude Code 会话不加载 `settings.json` 里的 `mcpServers`（2026-12-30 实测），所以在 T3 下 Claude 和其他 agent 一样，两个 server 都来自这里的注入。

## 共享记忆（snows-memory）

| 参数 | 值 |
|---|---|
| name | `snows-memory` |
| transport | stdio |
| command | `node` |
| args | `D:/Quant/SnowsHarness/hooks/memory-mcp.mjs`（换机器时改为仓库中该文件的绝对路径） |
| env | 无。调试时可加 `SNOWS_MEMORY_DEBUG=1` |

它读写 Claude Code 的原生记忆目录（`~/.claude/projects/<项目>/memory/`），项目按 git 主检出定位：T3 worktree 里的会话与主检出共享同一份记忆。`memory_recall` / `memory_save` 对四个 agent 可用；`memory_save` 拒绝密钥形态的内容，每个项目最多 60 条。规则中的指引由 portable manifest 的 rewrites 注入生成副本，`rules/` 原文保持 Claude 专属措辞不变。设计见 `docs/superpowers/specs/2026-12-30-shared-memory-design.md`。

## Hooks 与 Permissions

`hooks/` 下的脚本按 Claude Code 的事件名、stdin 载荷和退出码约定编写，不能直接搬到其他 agent。权限配置的格式和语义也各不相同，同样不移植。

各 agent 都有自己的 hooks 机制：

- Antigravity：工作区 `.agents/hooks.json`，全局 `~/.gemini/config/hooks.json`（T3 Code 使用私有 profile，不会带入全局 hooks）。
- Grok Build：`.cursor/hooks.json` 或 `~/.cursor/hooks.json`。
- Codex：`~/.codex/hooks.json`。

`action-guard` 和 `secret-detect` 是后续移植候选，移植时需要适配各自的工具名、载荷格式和返回格式。

## 与 agent 无关的检查

每个 agent 最终都要通过 git 提交代码，所以这一层检查对四个 agent 一样生效。

```bash
npm run hooks:install     # 设置本仓库 core.hooksPath=githooks
npm run hooks:check       # 确认已启用
npm run hooks:uninstall   # 关闭
npm run settle:check      # 检查当前 worktree 的全部改动
npm run settle:last       # 查看最近一次 settle 结果
```

| 入口 | 检查内容 |
|---|---|
| `githooks/pre-commit` | 暂存区新增行的密钥扫描、rules 字数预算、TODO 棘轮、可移植 `AGENTS.md` 能否生成、`npm test` |
| `githooks/pre-push` | 本次推送到该远程会新发布的提交做密钥扫描；推送的是当前 HEAD 时，再跑一遍 pre-commit 的其余检查 |
| `scripts/settle-check.mjs` | 自分支起点以来的提交和未提交改动做密钥扫描，确认 git hooks 仍启用，并跑 pre-commit 的其余检查 |

- 密钥扫描只报告文件、行号和类型，不输出密钥本身。有意放置的假值可以在同一行加 `snows-allow-secret`。
- 扫描范围是新增的行、新增文件的完整内容，以及 git 不按文本比较的文件。UTF-16 编码的文本会先解码再扫描；无法解码的二进制文件和超过 2 MB 的文件会在结果里列为 skipped，不会被悄悄放过。它基于正则表达式，只能挡住常见的凭据格式。
- pre-push 的扫描范围按被推送的那个远程计算。提交即使已经推到另一个远程，推到新的远程时仍会被扫描。
- 测试和预算检查读取工作区。如果有未暂存的改动，pre-commit 会提示，但不会自动 stash。
- Linux/macOS 要求 `githooks/` 下的文件可执行。`hooks:install` 会补上执行权限；在 Windows 上首次提交这两个文件时，先执行 `git update-index --chmod=+x githooks/pre-commit githooks/pre-push`，把执行权限写进仓库。
- `core.hooksPath` 是相对路径。worktree 如果检出的是还不包含 `githooks/` 的旧提交，就没有这些检查。
- 仓库如果已经设置了别的 `core.hooksPath`，或 `.git/hooks/` 里有自己的 hook，`hooks:install` 会拒绝执行，避免把它们悄悄关掉。确认后用 `npm run hooks:install -- --force`；原来的 `core.hooksPath` 会保存下来，`hooks:uninstall` 时恢复。
- 这些脚本需要 Node.js 22 或更高版本。

### T3 Code 接入

在 T3 Code 的 SnowsHarness 项目动作中添加：

| 名称 | 命令 | 触发 |
|---|---|---|
| Install harness hooks | `node scripts/install-githooks.mjs` | `runOnWorktreeCreate`，并等待它执行完（`async: false`） |
| Harness settle check | `node scripts/settle-check.mjs` | `runOnSettle` |

本机安装的 T3 Code 有以下限制：

- `runOnSettle` 在线程被 settle（归档到已完成）时运行，不是每轮对话结束时运行；没有独立 worktree 的线程会跳过。
- 输出只留在 T3 的终端里，不会回传给 agent，失败也不会阻止 settle。因此结果会追加写入仓库 git 公共目录下的 `snows-harness/settle.jsonl`，之后可以用 `npm run settle:last` 查看。
- 只有当 worktree 的起点提交包含这些脚本时才能生效。新 worktree 默认从远程默认分支创建，所以应在这些改动合并并推送之后再启用默认 worktree 模式。

`git commit --no-verify` 可以跳过 pre-commit。pre-push 和 settle 会再查一次被绕过的提交，但 pre-push 本身也能被跳过。在 agent 内部拦截 `--no-verify` 需要各 agent 的 hooks 适配器，留到后续阶段。要做到无法绕过，还需要远程仓库的 CI 或分支保护。

## Skills 来源

- 从 `zcode-plugin/skills/` 复制：`code-review-checklist`、`performance-guidelines`、`testing-guidelines`。原目录保留。`memory-palace` 已删除：共享记忆改由 `snows-memory` MCP 提供（见上文 MCP 一节）。
- 从 `commands/` 转换：`review-changes`（原 `review`，改名以避开 Grok Build 内置的 `/review`）、`build-fix`、`plan-project`、`commit-push-pr`、`health-check`。
- 未转换：`harness-check`、`context-audit`、`memory`、`index`，它们依赖 `~/.claude/` 或 Claude Code hooks。

## 后续事项

- `zcode-plugin/skills` 与 `skills/` 去重，改为由构建复制。
- 在各 agent 的 hooks 适配器中拦截 `git commit --no-verify`、`git commit -n` 和改写 `core.hooksPath` 的命令。
- `agents/*.md` 转换为各 agent 的 subagent 格式。
- `action-guard` / `secret-detect` 移植到 Antigravity / Cursor hooks。
- 把多 agent 部署接入 `gates:release`。
