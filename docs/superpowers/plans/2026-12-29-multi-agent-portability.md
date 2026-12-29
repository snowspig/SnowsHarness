# 多 Agent 可移植化（Codex / Grok Build / Antigravity）执行计划

> 执行者：Grok Build（Auto），在 `D:\Quant\SnowsHarness` 内完成。
> 目标：SnowsHarness 目前只服务 Claude Code（部署到 `~/.claude/`）。在 **不破坏现有 Claude 部署** 的前提下，把"可移植的部分"（规则 + skills）以各 agent 原生格式部署出去；不可移植的部分（hooks、permissions）写清楚边界。

## 0. 背景与约束（先读）

- T3 Code 只是控制平面，没有统一 harness。每个 agent 读自己的配置：
  | Agent | 项目规则 | 全局规则 | Skills |
  |---|---|---|---|
  | Claude Code | `CLAUDE.md`（可 `@AGENTS.md` 引入） | `~/.claude/`（现有 deploy.ps1 负责） | `~/.claude/skills` |
  | Codex | `AGENTS.md` | `~/.codex/AGENTS.md` | `~/.agents/skills`（需核实） |
  | Grok Build（Cursor 系） | `AGENTS.md`、`.cursor/rules/*.mdc` | 设置界面里的 User Rules（**非文件**，只能手动） | `~/.cursor/skills`（需核实） |
  | Antigravity | `AGENTS.md` / `GEMINI.md`、`.agents/skills` | `~/.gemini/config/`（规则、`skills/`、`mcp_config.json`） | `~/.gemini/config/skills/<name>/SKILL.md` |
- Antigravity 的权威说明在本机：`C:\Users\Tao\.t3\userdata\providers\antigravity\ac0a3dfd6dddb20962cecff6ee5fe65e19d3923be20e52c5ab52ff877f7e4c32\antigravity-acp\builtin\skills\agy-customizations\`（`SKILL.md` + `docs/rules.md`、`docs/skills.md`）。规则文件单文件上限 24,000 bytes。
- Codex / Cursor 的全局 skills 路径 **写代码前先用官方文档核实**，在 `docs/multi-agent.md` 里注明来源 URL；核实不了就只做项目级 + 在报告中标"未核实"，不要猜路径写入用户目录。
- 本机现状（已检查）：`~/.codex` 存在但无 `AGENTS.md`；`~/.gemini`、`~/.agents` 不存在；`~/.cursor` 存在但无 rules/mcp.json。
- 硬性约束：
  - 在新分支 `feat/multi-agent-portability` 上工作，按阶段小步提交；**不 push、不合并 main**。
  - 不改 `references/` 下任何子仓库；不改 `deploy.ps1` / `deploy.sh` / `settings.template.json` / `zcode-plugin/` / `user-instructions/`。
  - 不写任何 agent 的 MCP 配置文件（MCP 由 T3 Settings → Tools 统一管理，见阶段 5）。
  - 不读取、不输出 `~/.claude/settings.json` 中的密钥。
  - `npm test` 与 `npm run gates:pre-commit` 必须保持通过；`rules/` 文档预算不得提高。

## 1. 设计决策（为什么这样做）

1. **单一事实来源仍是 `rules/`**。进化闭环（`npm run evolve`）改进的是 `rules/`，所以其他 agent 的全局 `AGENTS.md` 必须从 `rules/` **生成**，而不是另起一份手写副本——否则会和进化结果漂移。
2. **Skills 采用通用 `SKILL.md` 格式**（YAML frontmatter：`name` = 目录名，小写短横线；`description` 必填），放在仓库根 `skills/`，一份源，多处部署。
3. **新部署器用 Node 单脚本**（跨平台），与现有 Claude 部署并列、互不干扰。只覆盖自己拥有的文件（通过 manifest 记录哈希），冲突时先备份。

## 2. 阶段与验收

### 阶段 1：项目级规则统一（本仓库）
- 新建仓库根 `AGENTS.md`：放所有 agent 共享的项目信息（这是什么、目录布局、`npm test` / gates 命令、协作原则、不要提交 settings.json 等）。
- 改 `CLAUDE.md`：第一行 `@AGENTS.md`，下面只保留 Claude 专属内容（deploy 到 `~/.claude`、hooks 架构、memory palace、settings 合并限制等）。**内容不得丢失**——迁移前后逐节对照。
- 验收：两文件合起来覆盖原 `CLAUDE.md` 全部信息；`AGENTS.md` < 24,000 bytes。

### 阶段 2：生成可移植全局规则
- 新增 `portable/manifest.json`：声明哪些 `rules/` 文件进入全局 `AGENTS.md`。默认：
  - 包含：`rules/common/*.md`，**除** `memory-palace.md`（依赖 Claude hooks）。
  - 包含：`rules/python/*.md`、`rules/frontend/*.md`，去掉 frontmatter，前面加一行作用域说明（如"仅在处理 Python 文件时适用"）。
  - 排除：`rules/harness-quality.md`、`rules/code-indexing.md`（Claude harness / MCP 专属；MCP 接入 T3 后再考虑加入）。
- 新增 `scripts/build-agents-md.mjs`：按 manifest 拼接，去掉 YAML frontmatter，文件头注明"自动生成，勿手改，源为 rules/"，输出到 `dist/AGENTS.md`（`dist/` 加入 `.gitignore`）。支持 `--check`（超过 24,000 bytes 或源文件缺失时非零退出）。
- grep 生成结果中的 Claude 专属词（如 `Agent tool`、`TodoWrite`、`/command`、`~/.claude`），**只列在报告里**，不自动改写 `rules/`。
- 验收：`node scripts/build-agents-md.mjs --check` 通过；测试覆盖 frontmatter 剥离、manifest 排除、超限报错。

### 阶段 3：Skills 源目录
- 新建 `skills/`。来源：
  - 复制 `zcode-plugin/skills/` 下 4 个 skill（不删原目录，重复问题记入后续事项）。
  - 把 `commands/` 中**不依赖 Claude 专属工具/hooks** 的命令转成 skill（候选：`review`、`build-fix`、`plan-project`、`commit-push-pr`）。`harness-check`、`context-audit`、`memory`、`index`、`health-check` 若依赖 Claude/hook 则跳过，并在报告中说明理由。
  - `agents/*.md` 本轮**不转**（subagent 机制各家不同），记入后续事项。
- 新增测试：每个 `skills/*/SKILL.md` 有合法 frontmatter，`name` 与目录名一致且匹配 `^[a-z0-9]+(-[a-z0-9]+)*$`，`description` 非空。

### 阶段 4：多 agent 部署器
- 新增 `scripts/deploy-agents.mjs`：
  - 参数：`--dry-run`、`--force`、`--target <codex,antigravity,grok,all>`（默认 all）、`--prune`。
  - 用户目录根可由环境变量 `SNOWS_AGENTS_HOME` 覆盖（默认 `os.homedir()`），供测试使用临时目录。
  - 目标映射（路径以阶段 0 的核实结果为准）：
    - codex：`dist/AGENTS.md` → `~/.codex/AGENTS.md`；`skills/*` → Codex 全局 skills 目录。
    - antigravity：`dist/AGENTS.md` → `~/.gemini/config/AGENTS.md`；`skills/*` → `~/.gemini/config/skills/`。
    - grok：`skills/*` → Cursor 全局 skills 目录；全局规则无法文件化 → 打印提示"请把 dist/AGENTS.md 内容粘到 Grok Build 设置 → Rules → User Rules"。
  - 部署前先跑 `build-agents-md --check`，失败则拒绝部署。
  - 所有权：写 `~/.snows-harness/agents-manifest.json` 记录已部署文件及哈希。目标文件已存在且不在 manifest 中（或被用户改过）→ 先备份为 `<file>.bak-<timestamp>` 再写，并在输出中提示。`--prune` 只删 manifest 中记录且源已删除的文件。
  - 幂等：第二次运行无变化时输出 "up to date"。
- 新增 `scripts/verify-agents-deploy.mjs`：哈希比对 已部署 == 源。
- `package.json` 新增：`deploy:agents`、`deploy:agents:dry`、`verify:agents`、`build:agents-md`。
- 测试（`tests/scripts/deploy-agents.test.mjs`，用临时 `SNOWS_AGENTS_HOME`）：dry-run 不写任何文件；force 写入正确路径；冲突时生成备份；重复运行幂等；prune 只删自己拥有的文件。

### 阶段 5：文档（MCP / hooks / 权限边界）
- 新增 `docs/multi-agent.md`：
  - 兼容矩阵：规则 / skills / MCP / hooks / permissions / subagents 在四个 agent 上的支持情况与本仓库的处理方式，附官方文档来源。
  - MCP：给出 code-index MCP（`hooks/code-index-mcp.js`）在 T3 **Settings → Tools** 中的添加参数（command、args、cwd/env），说明"MCP 统一由 T3 注入，不写各 agent 配置"。
  - Hooks / permissions：说明不可直接移植；注明 Antigravity（`.agents/hooks.json`）与 Cursor 均有自己的 hooks 机制，`action-guard`、`secret-detect` 是后续移植候选（需适配各自 payload 格式）。
- README 中英文各加一小节"其他 agent"：三条命令 + 链接到 `docs/multi-agent.md`。

### 阶段 6：验证与实际部署
1. `npm test`、`npm run gates:pre-commit` 全绿。
2. `npm run deploy:agents:dry`，把输出贴进报告。
3. 只对**已核实路径**执行 `npm run deploy:agents`（当前这些目标文件均不存在，属于纯新增）；随后 `npm run verify:agents` 通过。
4. 不运行 `deploy.ps1`，不动 `~/.claude/`。

## 3. 完成后的报告（必须包含）

- 分支名、每个提交的 hash 与一句话说明。
- 各 agent 全局 skills 路径的核实结论 + 来源 URL（未核实的明确标出）。
- 实际写入用户目录的文件清单、备份清单。
- 跳过的 commands 及理由；生成的 AGENTS.md 中残留的 Claude 专属词清单。
- 需要用户手动做的事（Grok Build User Rules 粘贴、T3 中添加 MCP 等）。
- `npm test` / gates 的最终结果。

## 4. 后续事项（本轮不做）

- `zcode-plugin/skills` 与 `skills/` 去重（改为由构建复制）。
- `agents/*.md` 转换为各 agent 的 subagent 格式。
- `action-guard` / `secret-detect` 移植到 Antigravity / Cursor hooks。
- 把多 agent 部署接入 `gates:release`。
