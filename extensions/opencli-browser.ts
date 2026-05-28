/**
 * OpenCLI Browser Extension for pi
 *
 * Wraps `opencli browser` commands as pi tools, enabling the LLM to browse
 * the web through your logged-in Chrome browser.
 *
 * Prerequisites:
 *   npm install -g @jackwener/opencli
 *   Chrome extension installed from Chrome Web Store (OpenCLI Browser Bridge)
 *
 * Registered tools:
 *   web_navigate   - Open a URL and get page state
 *   web_extract    - Extract page content as Markdown
 *   web_search     - Search the web via Baidu
 *   web_get_state  - Get interactive elements with their [N] indices
 *   web_click      - Click an element by index or CSS selector
 *   web_type       - Type text into an input
 *   web_scroll     - Scroll the page
 *   web_screenshot - Take a screenshot
 *   web_exec_js    - Execute arbitrary JavaScript in the page
 *   web_keys       - Press a keyboard key
 *   web_wait       - Wait for a condition (time, selector, text)
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { Type } from "typebox";
import { execSync } from "node:child_process";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const SESSION = "pi-agent";
const OPENCLI_CMD = "opencli"; // Assumes opencli is in PATH

let cachedProfile: string | null = null;

/** Discover the connected Chrome profile name from `opencli profile list`. */
function getProfile(): string {
  if (cachedProfile) return cachedProfile;
  try {
    const out = runOpencli("profile list", 10_000);
    const match = out.match(/^\s*(\S+)\s+—\s+connected/m);
    if (!match) throw new Error("No connected OpenCLI browser profile found. Is Chrome running with the OpenCLI extension?");
    cachedProfile = match[1];
    return cachedProfile;
  } catch (e: any) {
    throw new Error(`Failed to discover OpenCLI profile: ${e.message}`);
  }
}

/** Run an `opencli <args>` command synchronously and return stdout. */
function runOpencli(args: string, timeout = 30_000): string {
  const fullCmd = `${OPENCLI_CMD} ${args}`;
  try {
    return execSync(fullCmd, {
      encoding: "utf-8",
      timeout,
      windowsHide: true,
      maxBuffer: 10 * 1024 * 1024, // 10 MB
    });
  } catch (e: any) {
    return (e.stdout || "") + "\n" + (e.stderr || e.message || `${e}`);
  }
}

/** Run an `opencli browser <session> <args>` command. */
function browserCmd(args: string, timeout = 30_000): string {
  const profile = getProfile();
  return runOpencli(`browser ${profile} ${args}`, timeout);
}

/** Strip Node.js warning lines and "Update available" noise from opencli output. */
function cleanOutput(text: string): string {
  return text
    .replace(/^\(node:\d+\)\s.*\n/gm, "")
    .replace(/\n\s*Update available:.*\n\s*Run:.*/gs, "")
    .trim();
}

/** Try to parse a JSON object from the (potentially noisy) opencli output. */
function parseJsonResult<T = any>(text: string): T | null {
  const clean = cleanOutput(text);
  const jsonStart = clean.indexOf("{");
  if (jsonStart < 0) return null;
  try {
    return JSON.parse(clean.slice(jsonStart));
  } catch {
    return null;
  }
}

/** Find an element by CSS selector and return its index. */
function findElementIndex(selector: string): number | null {
  const raw = browserCmd(`find "${selector.replace(/"/g, '\\"')}"`);
  const json = parseJsonResult<{ matches_n: number; entries: Array<{ index: number }> }>(raw);
  return json?.entries?.[0]?.index ?? null;
}

/** Resolve a target (index or selector) to a numeric index string. */
function resolveTarget(
  targetIndex: number | undefined,
  findBySelector: string | undefined,
): string | { error: string } {
  if (findBySelector) {
    const idx = findElementIndex(findBySelector);
    if (idx == null) return { error: `Could not find element matching selector "${findBySelector}"` };
    return String(idx);
  }
  if (targetIndex != null) return String(targetIndex);
  return { error: "Must provide either targetIndex or findBySelector" };
}

// ---------------------------------------------------------------------------
// Extension entry point
// ---------------------------------------------------------------------------

export default function (pi: ExtensionAPI) {
  // Eagerly try to discover the profile on startup
  pi.on("session_start", async () => {
    try {
      cachedProfile = getProfile();
    } catch {
      // Profile not available yet – will retry on first tool call
    }
  });

  // ==================== web_navigate ====================
  pi.registerTool({
    name: "web_navigate",
    label: "Web Navigate",
    description:
      "Navigate the browser to a URL. Opens the URL in Chrome and returns the page state summary (URL, title, interactive element count). Use this first to open any website before extracting content or interacting.",
    promptSnippet: "Navigate browser to a URL and return page state overview",
    promptGuidelines: [
      "Use web_navigate to open any URL in the browser. After navigating, use web_extract to get full page content or web_get_state to see interactive elements with their indices.",
    ],
    parameters: Type.Object({
      url: Type.String({ description: "Full URL to navigate to (e.g., https://example.com/page)" }),
      waitForLoad: Type.Optional(
        Type.Number({ description: "Seconds to wait for the page to load after navigating (default: 2)" }),
      ),
    }),
    async execute(_id, params) {
      const wait = params.waitForLoad ?? 2;

      const openRaw = browserCmd(`open ${params.url}`);
      const openJson = parseJsonResult<{ url?: string; page?: string }>(openRaw);
      const pageId = openJson?.page ?? "";

      browserCmd(`wait time ${wait}`);

      const stateRaw = browserCmd("state", 15_000);
      const cleanState = cleanOutput(stateRaw);
      const interactiveCount = (cleanState.match(/\[\d+\]/g) || []).length;

      // Trim state output for readability
      const shortState = cleanState.length > 4000
        ? cleanState.slice(0, 4000) + `\n... (${cleanState.length - 4000} more chars, ${interactiveCount} interactive elements total)`
        : cleanState;

      return {
        content: [
          {
            type: "text",
            text: `🌐 Navigated to: ${params.url}\n📄 Page ID: ${pageId || "N/A"}\n🔢 Interactive elements: ${interactiveCount}\n\n--- Page State Preview ---\n${shortState}`,
          },
        ],
        details: { url: params.url, pageId, interactiveCount, waitForLoad: wait },
      };
    },
  });

  // ==================== web_extract ====================
  pi.registerTool({
    name: "web_extract",
    label: "Web Extract",
    description:
      "Extract the current page content as Markdown. Use this after web_navigate or web_search to get readable text content. Long pages are chunked – use chunkStart for pagination.",
    promptSnippet: "Extract current page content as Markdown (supports chunked pagination)",
    promptGuidelines: [
      "Use web_extract after web_navigate to get readable page content. If the response shows (Content truncated), use chunkStart with the reported nextStartChar to get the next chunk.",
      "Optionally pass a CSS selector to extract only a portion of the page.",
    ],
    parameters: Type.Object({
      selector: Type.Optional(
        Type.String({ description: "CSS selector to extract only a specific part of the page" }),
      ),
      chunkStart: Type.Optional(
        Type.Number({ description: "Character position to start extraction from, for paginated long pages" }),
      ),
    }),
    async execute(_id, params) {
      let args = "extract";
      if (params.selector) args += ` --selector "${params.selector.replace(/"/g, '\\"')}"`;
      if (params.chunkStart != null) args += ` --start ${params.chunkStart}`;

      const raw = browserCmd(args, 60_000);
      const json = parseJsonResult<any>(raw);

      if (json?.content) {
        const truncated = json.next_start_char != null;
        const header = `📍 URL: ${json.url || "N/A"}\n📝 Title: ${json.title || "N/A"}`;
        const pagination = truncated
          ? `\n\n⚠️ Content truncated at char ${json.end} of ${json.total_chars}. Use chunkStart=${json.next_start_char} to get the next chunk.`
          : "";

        return {
          content: [{ type: "text", text: `${header}${pagination}\n\n${json.content}` }],
          details: {
            url: json.url,
            title: json.title,
            truncated,
            totalChars: json.total_chars,
            nextStartChar: json.next_start_char,
          },
        };
      }

      return {
        content: [{ type: "text", text: cleanOutput(raw) }],
        details: {},
      };
    },
  });

  // ==================== web_search ====================
  pi.registerTool({
    name: "web_search",
    label: "Web Search",
    description:
      "Search the web using Google and return results. Automatically navigates to google.com with the query, waits for results, and extracts the page content. If Google is not available, falls back to Baidu.",
    promptSnippet: "Search the web via Google and return extracted results",
    promptGuidelines: [
      "Use web_search to search the web. Provide a clear search query. The tool handles the entire flow: navigate → wait → extract.",
      "For non-Google/non-Baidu search engines, compose the flow manually using web_navigate + web_get_state + web_type + web_keys + web_extract.",
    ],
    parameters: Type.Object({
      query: Type.String({ description: "Search query string (e.g., 'pi coding agent opencli browser integration')" }),
    }),
    async execute(_id, params) {
      const steps: string[] = [];
      const query = encodeURIComponent(params.query);

      // ===== 方式 1：Google 搜索（优先） =====
      steps.push("Trying Google search...");
      const googleUrl = `https://www.google.com/search?q=${query}&hl=zh-CN`;

      try {
        browserCmd(`open ${googleUrl}`);
        browserCmd("wait time 3");

        // 检查页面是否真的是搜索结果（Google 可能会显示 CAPTCHA 或 consent 页面）
        const stateCheck = cleanOutput(browserCmd("state", 10_000));
        const isBlocked = stateCheck.includes("unusual traffic") ||
                          stateCheck.includes("CAPTCHA") ||
                          stateCheck.includes("consent.google");

        if (!isBlocked) {
          steps.push("Google search successful, extracting results...");
          const raw = browserCmd("extract", 60_000);
          const json = parseJsonResult<any>(raw);

          if (json?.content && json.content.length > 50) {
            const truncated = json.next_start_char != null;
            return {
              content: [
                {
                  type: "text",
                  text: [
                    `🔍 Google 搜索结果: "${params.query}"`,
                    `📍 ${json.url}`,
                    `📝 ${json.title || ""}`,
                    truncated ? `\n⚠️ 内容已截断。使用 web_extract 配合 chunkStart=${json.next_start_char} 获取更多。` : "",
                    "",
                    json.content,
                  ].join("\n"),
                },
              ],
              details: { query: params.query, engine: "google", url: json.url, title: json.title, truncated, steps },
            };
          }
        }

        steps.push(`Google ${isBlocked ? "blocked (CAPTCHA/consent)" : "returned empty or short results"}, falling back to Baidu...`);
      } catch (e: any) {
        steps.push(`Google search failed: ${e.message || "unknown error"}, falling back to Baidu...`);
      }

      // ===== 方式 2：百度搜索（兜底） =====
      steps.push("Opening Baidu...");
      browserCmd("open https://www.baidu.com");
      browserCmd("wait time 2");

      // 找到百度搜索框 (#kw)
      const inputIdx = findElementIndex("#kw");
      if (inputIdx == null) {
        return {
          content: [{ type: "text", text: "Error: 找不到百度搜索框 (#kw)，页面结构可能已变化。请尝试手动使用 web_navigate + web_type 搜索。" }],
          details: { error: "Baidu search input not found", steps },
        };
      }

      steps.push(`在百度搜索: "${params.query}"`);
      browserCmd(`type ${inputIdx} "${params.query.replace(/"/g, '\\"')}"`);
      browserCmd("keys Enter");
      browserCmd("wait time 3");

      steps.push("提取百度搜索结果...");
      const raw = browserCmd("extract", 60_000);
      const json = parseJsonResult<any>(raw);

      if (json?.content) {
        const truncated = json.next_start_char != null;
        return {
          content: [
            {
              type: "text",
              text: [
                `🔍 百度搜索结果: "${params.query}"`,
                `📍 ${json.url}`,
                `📝 ${json.title || ""}`,
                truncated ? `\n⚠️ 内容已截断。使用 web_extract 配合 chunkStart=${json.next_start_char} 获取更多。` : "",
                "",
                json.content,
              ].join("\n"),
            },
          ],
          details: { query: params.query, engine: "baidu", url: json.url, title: json.title, truncated, steps },
        };
      }

      return {
        content: [{ type: "text", text: `搜索 "${params.query}" 完成。\n\n${cleanOutput(raw)}` }],
        details: { steps },
      };
    },
  });

  // ==================== web_get_state ====================
  pi.registerTool({
    name: "web_get_state",
    label: "Web Get State",
    description:
      "Get the current page state: URL, title, scroll position, and interactive elements with their [N] indices. Use this to discover which elements you can target with web_click, web_type, etc.",
    promptSnippet: "Show current page state with clickable element indices",
    promptGuidelines: [
      "Use web_get_state to inspect the page for interactive elements. Each element has a bracketed index like [84] that you can pass to web_click or web_type.",
      "After clicking or navigating, use web_get_state to see the updated page structure.",
    ],
    parameters: Type.Object({}),
    async execute() {
      const raw = browserCmd("state", 15_000);
      const clean = cleanOutput(raw);
      const interactiveCount = (clean.match(/\[\d+\]/g) || []).length;

      return {
        content: [
          {
            type: "text",
            text: `🔢 ${interactiveCount} interactive elements\n\n${clean.slice(0, 8000)}${clean.length > 8000 ? "\n\n... (truncated)" : ""}`,
          },
        ],
        details: { interactiveCount },
      };
    },
  });

  // ==================== web_click ====================
  pi.registerTool({
    name: "web_click",
    label: "Web Click",
    description:
      "Click an element on the page by its index (from web_get_state) or by a CSS selector. Waits briefly after clicking. Use this to navigate, submit forms, expand sections, etc.",
    promptSnippet: "Click an element by index or CSS selector",
    promptGuidelines: [
      "Use web_click to interact with page elements. Get element indices from web_get_state output (e.g., click the [87] submit button).",
      "You can also use findBySelector with a CSS selector like '#submit-btn' or '.nav-link'.",
    ],
    parameters: Type.Object({
      targetIndex: Type.Optional(Type.Number({ description: "Element index number from web_get_state (e.g., 87)" })),
      findBySelector: Type.Optional(Type.String({ description: "CSS selector to find and click (e.g., '#submit', '.btn')" })),
      waitAfter: Type.Optional(Type.Number({ description: "Seconds to wait after clicking (default: 1)" })),
    }),
    async execute(_id, params) {
      const resolved = resolveTarget(params.targetIndex, params.findBySelector);
      if (typeof resolved !== "string") {
        return { content: [{ type: "text", text: `Error: ${resolved.error}` }], details: { error: resolved.error } };
      }

      const wait = params.waitAfter ?? 1;
      const clickRaw = browserCmd(`click ${resolved}`);
      const json = parseJsonResult<any>(clickRaw);

      if (wait > 0) browserCmd(`wait time ${wait}`);

      return {
        content: [
          {
            type: "text",
            text: `👆 Clicked element ${resolved}${json ? ` — clicked: ${json.clicked}, matches: ${json.matches_n}` : ""}`,
          },
        ],
        details: { target: resolved, clicked: json?.clicked, matches_n: json?.matches_n },
      };
    },
  });

  // ==================== web_type ====================
  pi.registerTool({
    name: "web_type",
    label: "Web Type",
    description:
      "Type text into an input/textarea element identified by index or CSS selector. Clicks the element first, then types. Use clearFirst: true to replace existing text.",
    promptSnippet: "Type text into a form input",
    promptGuidelines: [
      "Use web_type to fill in search boxes, forms, and text areas. Get element indices from web_get_state.",
      "Set clearFirst: true to clear the field before typing new text.",
      "For the Baidu search box, the index is typically around 84 (input#kw).",
    ],
    parameters: Type.Object({
      targetIndex: Type.Optional(Type.Number({ description: "Element index from web_get_state" })),
      findBySelector: Type.Optional(Type.String({ description: "CSS selector like '#kw' or 'input[name=q]'" })),
      text: Type.String({ description: "Text to type into the element" }),
      clearFirst: Type.Optional(Type.Boolean({ description: "Clear existing content before typing (default: false)" })),
    }),
    async execute(_id, params) {
      const resolved = resolveTarget(params.targetIndex, params.findBySelector);
      if (typeof resolved !== "string") {
        return { content: [{ type: "text", text: `Error: ${resolved.error}` }], details: { error: resolved.error } };
      }

      if (params.clearFirst) {
        browserCmd(`fill ${resolved} ""`);
      }

      const safeText = params.text.replace(/"/g, '\\"');
      const raw = browserCmd(`type ${resolved} "${safeText}"`);
      const json = parseJsonResult<any>(raw);

      return {
        content: [
          {
            type: "text",
            text: `⌨️ Typed "${params.text}" into element ${resolved}.${json ? ` typed: ${json.typed}, autocomplete: ${json.autocomplete}` : ""}`,
          },
        ],
        details: { target: resolved, text: params.text, typed: json?.typed, autocomplete: json?.autocomplete },
      };
    },
  });

  // ==================== web_scroll ====================
  pi.registerTool({
    name: "web_scroll",
    label: "Web Scroll",
    description: "Scroll the current page up, down, to top, or to bottom. Use this to reveal more content before extracting.",
    promptSnippet: "Scroll the browser page",
    promptGuidelines: [
      "Use web_scroll to scroll the page. Directions: 'down' (default), 'up', 'top', 'bottom'.",
      "For pixel-precise scrolling use direction 'down' or 'up' with the amount parameter.",
    ],
    parameters: Type.Object({
      direction: Type.Optional(
        Type.String({ description: "Scroll direction: 'down', 'up', 'top', or 'bottom' (default: 'down')" }),
      ),
      amount: Type.Optional(Type.Number({ description: "Pixels to scroll (for down/up directions only)" })),
    }),
    async execute(_id, params) {
      const dir = params.direction || "down";

      switch (dir) {
        case "top":
          browserCmd("scroll top");
          break;
        case "bottom":
          browserCmd("scroll bottom");
          break;
        default:
          if (params.amount != null) {
            browserCmd(`scroll ${dir} ${params.amount}`);
          } else {
            browserCmd(`scroll ${dir}`);
          }
      }

      return {
        content: [
          {
            type: "text",
            text: `📜 Scrolled ${dir}${params.amount != null ? ` by ${params.amount}px` : ""}.`,
          },
        ],
        details: { direction: dir, amount: params.amount },
      };
    },
  });

  // ==================== web_screenshot ====================
  pi.registerTool({
    name: "web_screenshot",
    label: "Web Screenshot",
    description: "Take a screenshot of the current browser page and save it to a PNG file.",
    promptSnippet: "Take a screenshot of the current page",
    promptGuidelines: [
      "Use web_screenshot to capture the current page visually. Saves to the specified path (default: ./screenshot.png).",
    ],
    parameters: Type.Object({
      filePath: Type.Optional(
        Type.String({ description: "File path to save screenshot (default: ./screenshot.png)" }),
      ),
    }),
    async execute(_id, params) {
      const path = params.filePath || "./screenshot.png";
      browserCmd(`screenshot "${path.replace(/"/g, '\\"')}"`, 30_000);

      return {
        content: [{ type: "text", text: `📸 Screenshot saved to: ${path}` }],
        details: { path },
      };
    },
  });

  // ==================== web_exec_js ====================
  pi.registerTool({
    name: "web_exec_js",
    label: "Web Exec JS",
    description: "Execute arbitrary JavaScript code in the current page context and return the result. Useful for scraping, extracting data, or interacting with the page programmatically.",
    promptSnippet: "Execute JavaScript in the browser page context",
    promptGuidelines: [
      "Use web_exec_js for advanced interactions not covered by other tools. The JS runs in the actual page context with full DOM access.",
      "Keep code concise. Use return to get values back: 'return document.title'.",
    ],
    parameters: Type.Object({
      code: Type.String({ description: "JavaScript code to execute. Use 'return ...' to get values back." }),
    }),
    async execute(_id, params) {
      const oneLine = params.code.replace(/\n/g, " ").replace(/"/g, '\\"');
      const raw = browserCmd(`eval "${oneLine}"`);

      return {
        content: [{ type: "text", text: `⚡ JS result:\n${cleanOutput(raw).slice(0, 4000)}` }],
        details: {},
      };
    },
  });

  // ==================== web_keys ====================
  pi.registerTool({
    name: "web_keys",
    label: "Web Keys",
    description:
      "Press a keyboard key on the current page. Useful for Enter (submit forms), Escape (close dialogs), Tab (navigate fields), ArrowDown/ArrowUp/PageDown, etc.",
    promptSnippet: "Press a keyboard key in the browser",
    promptGuidelines: [
      "Use web_keys to press special keys. Common keys: Enter, Escape, Tab, ArrowDown, ArrowUp, ArrowLeft, ArrowRight, PageDown, PageUp, Home, End, Backspace, Delete.",
      'For typing regular text, use web_type instead.',
    ],
    parameters: Type.Object({
      key: Type.String({ description: "Key name to press (Enter, Escape, Tab, ArrowDown, ArrowUp, PageDown, Backspace, etc.)" }),
    }),
    async execute(_id, params) {
      const raw = browserCmd(`keys ${params.key}`);

      return {
        content: [{ type: "text", text: `⌨️ Pressed: ${params.key} — ${cleanOutput(raw)}` }],
        details: { key: params.key },
      };
    },
  });

  // ==================== web_wait ====================
  pi.registerTool({
    name: "web_wait",
    label: "Web Wait",
    description:
      "Wait for a condition on the page. Wait types: 'time' (seconds), 'selector' (CSS selector appears), or 'text' (text appears on page). Use after navigation or clicks before extracting content.",
    promptSnippet: "Wait for a condition (time, selector presence, or text appearance)",
    promptGuidelines: [
      "Use web_wait after navigation or interaction to ensure the page is ready before extracting content.",
      "Wait for 'time' with seconds (e.g., wait time 3), 'selector' with a CSS selector (e.g., wait selector '.results-loaded'), or 'text' with expected text.",
    ],
    parameters: Type.Object({
      waitType: Type.String({ description: "Type of wait: 'time' (sleep seconds), 'selector' (CSS selector appears), 'text' (text content appears)" }),
      value: Type.String({ description: "Value: seconds for time, CSS selector for selector, text string for text" }),
    }),
    async execute(_id, params) {
      const raw = browserCmd(`wait ${params.waitType} "${params.value.replace(/"/g, '\\"')}"`);

      return {
        content: [{ type: "text", text: `⏳ Waited for ${params.waitType}: "${params.value}" — ${cleanOutput(raw)}` }],
        details: { waitType: params.waitType, value: params.value },
      };
    },
  });
}
