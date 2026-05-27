/**
 * Message Queue Extension for pi (sun package)
 *
 * When the agent is busy working, new user inputs go into a visible queue
 * displayed above the editor. Queued messages execute one by one when the
 * agent finishes each task.
 *
 * Shortcut: Alt+Q — abort current agent response and inject the latest
 * queued message immediately into the session.
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

interface QueuedMessage {
  id: number;
  text: string;
  images?: Array<{ type: "image"; source: { type: "base64"; mediaType: string; data: string } }>;
  timestamp: number;
}

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------

let queue: QueuedMessage[] = [];
let nextId = 1;
let isProcessingQueue = false;

// ---- widget key ----
const WIDGET_KEY = "sun-queue";

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function renderQueue(): string[] {
  if (queue.length === 0) return [];

  const lines: string[] = [];
  const maxShow = Math.min(queue.length, 5); // Show at most 5 pending items

  lines.push(`📋 命令队列 (${queue.length} 个待执行 | Alt+Q 打断注入最新)`);

  for (let i = 0; i < maxShow; i++) {
    const item = queue[i];
    const preview = item.text.length > 60
      ? item.text.slice(0, 57) + "..."
      : item.text;
    const icon = i === 0 ? "▶" : "  ";
    lines.push(`   ${icon} ${i + 1}. ${preview}`);
  }

  if (queue.length > maxShow) {
    lines.push(`   ... 还有 ${queue.length - maxShow} 个`);
  }

  return lines;
}

function updateWidget(ctx: { ui: { setWidget: (key: string, lines: string[]) => void } }) {
  const lines = renderQueue();
  ctx.ui.setWidget(WIDGET_KEY, lines.length > 0 ? lines : []);
  if (lines.length === 0) {
    ctx.ui.setWidget(WIDGET_KEY, undefined as any);
  }
}

async function processQueue(pi: ExtensionAPI) {
  if (isProcessingQueue) return;
  if (queue.length === 0) return;

  isProcessingQueue = true;
  const item = queue.shift()!;
  updateWidgetIdle();

  // Small delay so the UI updates before sending
  await new Promise((r) => setTimeout(r, 100));

  if (item.images && item.images.length > 0) {
    pi.sendUserMessage(
      [
        { type: "text" as const, text: item.text },
        ...item.images,
      ],
    );
  } else {
    pi.sendUserMessage(item.text);
  }

  isProcessingQueue = false;
}

function updateWidgetIdle() {
  const lines = renderQueue();
  // We need a way to update the widget from outside an event handler.
  // This is called from processQueue which is called from agent_end.
  // We'll update in the event handler directly.
}

// ---------------------------------------------------------------------------
// Extension
// ---------------------------------------------------------------------------

export default function (pi: ExtensionAPI) {
  // ---- Intercept input when agent is busy ----
  pi.on("input", async (event, ctx) => {
    if (ctx.isIdle()) return { action: "continue" as const }; // Normal flow

    // Agent is busy — queue the message
    const item: QueuedMessage = {
      id: nextId++,
      text: event.text,
      images: event.images,
      timestamp: Date.now(),
    };
    queue.push(item);

    updateWidget(ctx);
    ctx.ui.notify(`📋 已加入队列 (第 ${queue.length} 位)`, "info");

    return { action: "handled" as const };
  });

  // ---- Process queue when agent finishes ----
  pi.on("agent_end", async (_event, ctx) => {
    updateWidget(ctx);
    await processQueue(pi);
    updateWidget(ctx);
  });

  // ---- Shortcut: abort + inject latest ----
  pi.registerShortcut("alt+q", {
    description: "打断当前回复，注入队列最新消息",
    handler: async (ctx) => {
      if (queue.length === 0) {
        ctx.ui.notify("队列为空，没有可注入的消息", "warning");
        return;
      }

      // Abort current agent
      ctx.abort();

      // Take the LATEST queued message
      const latest = queue.pop()!;

      // Clear the queue
      queue = [];
      updateWidget(ctx);

      ctx.ui.notify(`⚡ 已打断，注入: "${latest.text.slice(0, 40)}..."`, "info");

      // Small delay for abort to propagate
      await new Promise((r) => setTimeout(r, 200));

      if (latest.images && latest.images.length > 0) {
        pi.sendUserMessage(
          [
            { type: "text" as const, text: latest.text },
            ...latest.images,
          ],
        );
      } else {
        pi.sendUserMessage(latest.text);
      }
    },
  });

  // ---- Clear widget on startup ----
  pi.on("session_start", async (_event, ctx) => {
    queue = [];
    nextId = 1;
    isProcessingQueue = false;
    ctx.ui.setWidget(WIDGET_KEY, undefined as any);
  });
}
