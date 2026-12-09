# agent-kit

我个人的 agent 资产：状态栏、skills、hooks。目标是**换台机器 `node install.js` 就能复原我的工作环境**。

与 `ai-dev-workflow` 的分工：那边是装在项目里的完整研发工作流（状态机 + 门禁 + 项目记忆），这边是**跨项目跟着我走**的个人配置。

## 布局

分层的判断标准只有一条：**换一个 agent，这段内容还成立吗**。成立就放顶层，不成立才进 agent 目录。

```
skills/       自定义 skill —— SKILL.md 是跨 agent 格式，不专属 Claude
claude/       Claude Code 专有
  statusline/   状态栏：模型 / 上下文占用 / 目录+分支 / 花费
                statusline.js  实际脚本，被 settings.json 直接调用
                test.js        离线预览，不用开 Claude 就能看效果
  hooks/        hook 脚本（事件名与退出码约定是 Claude 的 schema）
codex/        Codex 专有（读 config.toml 而非 JSON）
install.js    把资产接进对应 agent 的配置
```

`skills/` 不放 `claude/` 下：Codex、Cursor、Cline 读同一份 SKILL.md，锁进某个宿主目录，别的 agent 想用就只能复制一份，之后两份各改各的。

约定：**仓库是唯一来源**。`install.js` 把配置里的相关键指向本仓库文件、把 skill 链接出去，不复制副本——改完立即生效，也避免两份同名文件各改各的、谁都不知道另一个存在。

## 装上

```bash
node install.js                # 接状态栏 + 链接 skills，改动前先备份
node install.js --dry-run      # 先看要改什么
node install.js --verify       # 检查是否已接好（有漂移则退出码 1）
node install.js --status       # 列出探测到的配置目录及其状态
node install.js --skills-only  # 只处理 skill 链接
node install.js --config-dir D # 只动 D：不碰另一个配置目录，也不碰共享库
```

`install.js` 只动它声明拥有的键和 `skills/` 里的链接，其余配置（env、permissions、别的 hooks）原样保留。

### 它会往哪些地方写

| 位置 | 写什么 |
|---|---|
| 每个 Claude 配置目录的 `settings.json` | `statusLine` 键，指向本仓库 |
| 每个 Claude 配置目录的 `skills/` | 每个 skill 一个链接 |
| `~/.agents/skills/` | 同上——这是本机既有的跨 agent 共享库，Codex 等从这里读 |

链接一律用 junction（Windows 下不需要开发者模式或管理员权限；POSIX 用目录符号链接）。

**目标位置已经存在同名内容时不会覆盖**：如果那是一个真目录或普通文件，脚本报 `CONFLICT` 并原样留着，交给你手工处理。只有当它已经是指向别处的链接时才会重新指向——`unlink` 只删链接本身，删不到内容。

### 关于多个配置目录

这台机器上会同时接两处，因为它们是**两个不同的会话环境**，不是重复：

| 目录 | 谁在用 |
|---|---|
| `~/.claude` → `D:\tool-data\.claude\` | 本地终端里的 Claude Code |
| `$CLAUDE_CONFIG_DIR` → `D:\tool-data\.icube-remote-ssh\` | remote-SSH 会话（比如我此刻所在的这个） |

宿主可以用 `CLAUDE_CONFIG_DIR` 把 Claude 指到非默认目录，remote-SSH、容器、多身份切换都会这么干。**skills 只从当前会话激活的那个目录读**——这一点是实测的：本机 `~/.claude/skills` 里有 `ego-browser`，`$CLAUDE_CONFIG_DIR/skills` 里只有 `orchestration`，而跑在后者的会话列不出前者。所以只接一个目录，换个会话就既没状态栏也没 skill。默认全接；要收窄用 `--config-dir`。


## 状态栏

```
reasoning-std │ ctx ■■■■········  38% 76.2k/200k │ left 124k │ amaran-desktop main │ $1.08 │ 15m40s
```

几处不那么显然的取舍：

- **上下文占用是从 transcript 反推的。** Claude Code 2.1.340 喂给状态栏的 JSON 只有 `session_id` / `transcript_path` / `model` / `workspace` / `cost` / `exceeds_200k_tokens`，**没有 token 数**（`used_percentage`、`context_window_size` 是 `/context` 命令的内部字段，不在 payload 里）。所以脚本倒序读 `transcript_path`，取**最近一条真实 API 响应**的 usage 块，按 `input_tokens + cache_read_input_tokens + cache_creation_input_tokens` 算出占用——这正是下一轮请求实际会带上的量。
- **跳过 `isSidechain`。** 子代理 turn 有自己的上下文，混进来会把数字算成别人的。同样跳过 `model: "<synthetic>"` 的占位行（没有真实 usage）。
- **只读 transcript 末尾 512KB。** 长会话的 transcript 会涨到几十 MB，全量读会让状态栏每次刷新都卡。
- **git 分支查询带 400ms 超时和 `--no-optional-locks`。** 仓库正被 rebase/gc 占着时，宁可这一格空着也不冻住输入框，同时避免状态栏自己留下 `index.lock`。
- 没找到 usage 时显示灰条 `—` 而不是 `0%`——"还没发过请求"和"占了 0 个 token"是两回事。

### 上下文窗口大小

脚本按 **200k** 算百分比。走自建网关（`ANTHROPIC_BASE_URL`）时 Claude Code 不知道后端模型的真实窗口，需要你告诉它：

```powershell
setx CLAUDE_CTX_WINDOW 1000000    # 永久，设完重开终端
$env:CLAUDE_CTX_WINDOW = 1000000  # 当前会话
```

模型名里带 `[1m]` 会自动识别成 1M。要看完整明细用内置 `/context`，状态栏只负责常驻可见。

## 预览

状态栏只在渲染时被调用，改完不易看出效果，所以有独立预览：

```bash
node claude/statusline/test.js
```

拿本机最近的真实 transcript 造几种 payload 跑一遍，顺带验证脏输入不会让状态栏变空白。

## 待办

- [ ] `skills/`：把常手写的流程沉淀成 skill（目录空着，install.js 已就绪）
- [ ] `~/.agents/skills/` 里那 20 个 skill 无版本管理，值得纳进本仓库的挑出来移进来
- [ ] `claude/hooks/`：原先全局 hooks 全指向已卸载的 Orca，已清空，按需重写
- [ ] `codex/`：Codex 读 `~/.codex/config.toml`（TOML），需要单独的 writer，不能套用 JSON 那套；它的 skills 直接来自共享库，不用另外接
- [ ] 已知限制：状态栏只在渲染时刷新，停手不动时数字不变
