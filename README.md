# agent-kit

我个人的 agent 资产：状态栏、skills、hooks。目标是**换台机器 `node install.js` 就能复原我的工作环境**。

与 `ai-dev-workflow` 的分工：那边是装在项目里的完整研发工作流（状态机 + 门禁 + 项目记忆），这边是**跨项目跟着我走**的个人配置。

## 布局

按 agent 分目录——payload 格式、配置位置、transcript 结构都不通用，混在一层将来一定分不清哪段代码服务于谁：

```
claude/       Claude Code 专属
  statusline/   状态栏：模型 / 上下文占用 / 目录+分支 / 花费
                statusline.js  实际脚本，被 settings.json 直接调用
                test.js        离线预览，不用开 Claude 就能看效果
  skills/       自定义 skill（待填）
  hooks/        hook 脚本（待填）
codex/        Codex 专属（待填；注意它读 config.toml 而非 JSON）
install.js    把资产接进对应 agent 的配置
```

约定：**仓库是唯一来源**。`install.js` 只把配置里的相关键指向本仓库的文件路径，不往 `~/.claude` 复制副本——改完立即生效，也避免出现两份同名文件各改各的、谁都不知道另一个存在。

## 装上

```bash
node install.js            # 写配置，原文件先备份
node install.js --dry-run  # 先看要改什么
node install.js --verify   # 检查是否已接好
node install.js --status   # 列出探测到的配置目录及其状态
```

`install.js` 只动它声明拥有的键，其余配置（env、permissions、别的 hooks）原样保留；写入前带时间戳备份。

### 关于多个配置目录

这台机器上 `install.js` 会同时接两处，因为它们是**两个不同的会话环境**，不是重复：

| 目录 | 谁在用 |
|---|---|
| `~/.claude` → `D:\tool-data\.claude\` | 本地终端里的 Claude Code |
| `$CLAUDE_CONFIG_DIR` → `D:\tool-data\.icube-remote-ssh\` | remote-SSH 会话（比如我此刻所在的这个） |

宿主可以用 `CLAUDE_CONFIG_DIR` 把 Claude 指到非默认目录，remote-SSH、容器、多身份切换都会这么干。所以别假设 `~/.claude` 就是唯一入口——只装它的话，换个会话打开就没有状态栏。默认全装；要收窄用 `--config-dir`。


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

- [ ] `claude/skills/`：把常手写的流程沉淀成 skill
- [ ] `claude/hooks/`：原先全局 hooks 全指向已卸载的 Orca，已清空，按需重写
- [ ] `codex/`：Codex 读 `~/.codex/config.toml`（TOML），需要单独的 writer，不能套用 JSON 那套
- [ ] 已知限制：状态栏只在渲染时刷新，停手不动时数字不变
