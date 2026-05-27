# sun

个人 pi 扩展包，包含浏览器控制和消息队列两个扩展。

## 扩展列表

### 1. opencli-browser — 浏览器控制

基于 OpenCLI 的 Chrome 浏览器操控工具，让 LLM 能直接浏览网页。

**前提条件：**
- `npm install -g @jackwener/opencli`
- OpenCLI Browser Bridge Chrome 扩展
- Chrome 运行中且扩展已连接

**11 个工具：**

| 工具 | 说明 |
|------|------|
| `web_navigate` | 打开 URL，获取页面状态 |
| `web_extract` | 提取页面内容为 Markdown |
| `web_search` | 通过百度搜索 |
| `web_get_state` | 显示可交互元素及 [N] 索引 |
| `web_click` | 按索引或 CSS 选择器点击 |
| `web_type` | 在输入框键入文字 |
| `web_scroll` | 滚动页面 |
| `web_screenshot` | 截图保存 |
| `web_exec_js` | 执行 JavaScript |
| `web_keys` | 模拟按键 |
| `web_wait` | 等待条件（时间/选择器/文本） |

### 2. message-queue — 消息队列

Agent 工作时新输入进入可见队列，逐条执行。

**功能：**
- Agent 忙碌时，新输入自动排队，显示在输入框上方
- 当前任务完成后自动执行下一条
- `Alt+Q` 打断当前回复，立刻注入队列最新消息

## 安装

```bash
pi install git:github.com/sunheyi6/sun
```

## 全局约束

`AGENTS.md` 包含 Windows 原生环境执行规则，复制到项目根目录或 `~/.pi/agent/` 即可生效。
