hook 脚本放这里，由 ~/.claude/settings.json 的 hooks 键指向本仓库的绝对路径。

注意：hooks 会拦截每一次工具调用，脚本出错或变慢会直接拖住整个会话。
之前这里是一整套指向已卸载 Orca 的死链，所以清掉后 settings.json 里 hooks 是空的。
新写 hook 时先手工喂一份 payload 验证，再挂进配置。

常用事件的输入（都是 stdin 上的 JSON）：
  PreToolUse     tool_name, tool_input, tool_use_id
  PostToolUse    上述 + tool_response
  SessionStart   source
  Stop           stop_hook_active
退出码：0 静默；2 把 stderr 给模型看；其它只提示给你。
