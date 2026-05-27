# Agents

## Environment
- **优先在 Windows 原生环境执行命令**，使用 `git.exe`、`cmd.exe`、`powershell.exe` 等 Windows 可执行文件
- 避免依赖 WSL 的 bash，因为网络配置（代理、SSH）与 Windows 不同步
- 项目路径使用 Windows 格式（如 `D:\project\cli`）

## Core Principles
- 少即是多：不为 LLM 添加多余的分类/过滤层，让模型直接面对问题
- 客户端不做决策：不做意图识别、不自动推进计划，把控制权交给 agent 自己
- 安全通过执行层确认弹窗实现，而非预分类关键词匹配
