# sun

OpenCLI Browser extension for [pi](https://pi.dev) — adds 11 web browsing tools powered by your logged-in Chrome browser.

## Prerequisites

- [opencli](https://github.com/jackwener/opencli): `npm install -g @jackwener/opencli`
- OpenCLI Browser Bridge Chrome extension (from Chrome Web Store)
- Chrome running with the extension connected

## Tools

| Tool | Description |
|------|-------------|
| `web_navigate` | Open a URL and get page state overview |
| `web_extract` | Extract page content as Markdown |
| `web_search` | Search via Baidu |
| `web_get_state` | Show interactive elements with [N] indices |
| `web_click` | Click element by index or CSS selector |
| `web_type` | Type text into inputs |
| `web_scroll` | Scroll the page |
| `web_screenshot` | Take a screenshot |
| `web_exec_js` | Execute JavaScript in page context |
| `web_keys` | Press keyboard keys |
| `web_wait` | Wait for time, selector, or text |

## Install

```bash
pi install git:github.com/YOUR_USERNAME/sun
```

## Test locally

```bash
pi -e ./extensions/opencli-browser.ts
```
