# skills/

跨 agent 通用的 skill。**每个一个目录，目录名即 skill 名，里面必须有 `SKILL.md`**：

```
skills/
  my-skill/
    SKILL.md      # 必需：frontmatter + 正文
    scripts/      # 可选
    references/   # 可选
```

`install.js` 把这里的每个 skill 链接进 `~/.agents/skills/`（共享库）和每个 Claude 配置目录的 `skills/`。仓库是真实来源，改完即生效，不用重装。

## 为什么不放在 claude/ 下

SKILL.md 是跨 agent 格式，Codex、Cursor、Cline 读同一份。放进 `claude/` 等于把公共资产锁在某个宿主里，别的 agent 想用只能复制，然后两份各改各的。

宿主专有的东西才进 `claude/`：状态栏（依赖 Claude 的 payload 字段）、hooks（`settings.json` 的 hooks 键是 Claude 的 schema，各 agent 的事件名和退出码约定都不同）。判断标准就一条——**换一个 agent 这段内容还成立吗**。

## frontmatter

```yaml
---
name: my-skill
description: 说清「什么情况该用它」——这是模型决定加载与否的唯一依据
---
```

`description` 写触发条件，不要写功能介绍。「改动跨多个仓库、或要发 MR 时」是触发条件，「多仓库工具」不是。前者模型能判断此刻是否相关。

## 与既有 skill 库的分工

`~/.agents/skills/` 已有 20 个 skill，部分来自 GitHub（`~/.agents/.skill-lock.json` 记来源和 hash，由 vercel-labs 那套 skills CLI 管）。

- **外部装的**：留在库里，由那个 CLI 更新，本仓库不碰
- **自己写的**：放本仓库，链接进库，于是有 git 历史

注意 `~/.agents` 本身不是 git 仓库，所以那 20 个 skill 目前**没有版本管理**。想把哪个纳入管理，就移进本仓库提交，install.js 会再把链接指回来。
