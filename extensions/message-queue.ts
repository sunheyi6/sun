/**
 * Message Queue Extension for pi (sun package)
 *
 * When the agent is busy working, new user inputs go into a visible queue
 * displayed above the editor. Queued messages execute one by one when the
 * agent finishes each task.
 *
 * Shortcuts:
 *   Alt+Q       — abort current agent response and inject the latest queued message
 *   Alt+1~5     — delete the message at position N in the queue
 *   Alt+D       — delete the oldest (first) queued message
 *   Alt+Shift+D — delete the newest (last) queued message
 */

import type { ExtensionAPI } from "@earendil-works/pi-coding-agent";
import { visibleWidth } from "@earendil-works/pi-tui";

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
let tuiRef: any = null;

// ---- widget key ----
const WIDGET_KEY = "sun-queue";
const MAX_PREVIEW_LENGTH = 48; // Compact preview to simulate smaller text
const DEL_BTN_COLUMN = 68;     // Right-align delete button at ~column 68

// ---------------------------------------------------------------------------
// Widget rendering (TUI-themed, compact)
// ---------------------------------------------------------------------------

function buildQueueLines(theme: any): string[] {
  if (queue.length === 0) return [];

  const lines: string[] = [];
  const maxShow = Math.min(queue.length, 5); // Show at most 5 pending items

  // ---- Header: dim for "smaller" feel, with shortcut hints ----
  const shortcuts = [
    theme.fg("muted", "Alt+Q:注入"),
    theme.fg("muted", "Alt+1~5:删对应"),
  ].join("  ");
  lines.push(theme.fg("dim", `📋 Queue (${queue.length} pending)  `) + shortcuts);

  // ---- Queued items ----
  for (let i = 0; i < maxShow; i++) {
    const item = queue[i];
    const preview =
      item.text.length > MAX_PREVIEW_LENGTH
        ? item.text.slice(0, MAX_PREVIEW_LENGTH - 3) + "..."
        : item.text;
    const num = theme.fg("dim", `${i + 1}:`);
    // Delete button for this message position
    const delBtn = theme.fg("muted", `[✕${i + 1}]`);

    const content = `${num}`;

    // Right-align the delete button
    const contentVisibleWidth = visibleWidth(content);
    const padding = Math.max(2, DEL_BTN_COLUMN - contentVisibleWidth);
    lines.push(content + " ".repeat(padding) + delBtn);
  }

  if (queue.length > maxShow) {
    const remaining = queue.length - maxShow;
    lines.push(`   ${theme.fg("dim", `... and ${remaining} more`)}`);
  }

  return lines;
}

// ---------------------------------------------------------------------------
// Queue operations
// ---------------------------------------------------------------------------

/** Delete the message at the given 1-based position. Returns false if out of range. */
function deleteAtIndex(ctx: any, index: number): boolean {
  if (index < 1 || index > queue.length) return false;
  const removed = queue.splice(index - 1, 1)[0];
  ctx.ui.notify(`🗑 已删除第${index}位: "${removed.text.slice(0, 30)}..."`, "info");
  return true;
}

function deleteOldest(ctx: any): boolean {
  return deleteAtIndex(ctx, 1);
}

function deleteNewest(ctx: any): boolean {
  return deleteAtIndex(ctx, queue.length);
}

async function processQueue(pi: ExtensionAPI) {
  if (isProcessingQueue) return;
  if (queue.length === 0) return;

  isProcessingQueue = true;
  const item = queue.shift()!;

  // Small delay so the UI picks up the updated queue before sending
  await new Promise((r) => setTimeout(r, 100));

  if (item.images && item.images.length > 0) {
    pi.sendUserMessage([
      { type: "text" as const, text: item.text },
      ...item.images,
    ]);
  } else {
    pi.sendUserMessage(item.text);
  }

  isProcessingQueue = false;
}

// ---------------------------------------------------------------------------
// Extension entry point
// ---------------------------------------------------------------------------

export default function (pi: ExtensionAPI) {
  // ---- Set up themed widget on session start ----
  pi.on("session_start", async (_event, ctx) => {
    queue = [];
    nextId = 1;
    isProcessingQueue = false;

    // Use the theme-aware widget form: render function accesses current queue state
    ctx.ui.setWidget(WIDGET_KEY, (tui, theme) => {
      tuiRef = tui;
      return {
        render: () => {
          if (queue.length === 0) return [];
          return buildQueueLines(theme);
        },
        invalidate: () => {},
      };
    });
  });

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

    ctx.ui.notify(`📋 已加入队列 (第 ${queue.length} 位)`, "info");
    tuiRef?.requestRender();

    return { action: "handled" as const };
  });

  // ---- Process queue when agent finishes ----
  pi.on("agent_end", async (_event, ctx) => {
    tuiRef?.requestRender();
    await processQueue(pi);
    tuiRef?.requestRender();
  });

  // ---- Shortcut: Alt+Q — abort + inject latest ----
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
      tuiRef?.requestRender();

      ctx.ui.notify(`⚡ 已打断，注入: "${latest.text.slice(0, 40)}..."`, "info");

      // Small delay for abort to propagate
      await new Promise((r) => setTimeout(r, 200));

      if (latest.images && latest.images.length > 0) {
        pi.sendUserMessage([
          { type: "text" as const, text: latest.text },
          ...latest.images,
        ]);
      } else {
        pi.sendUserMessage(latest.text);
      }
    },
  });

  // ---- Shortcut: Alt+N (1~5) — delete message at position N ----
  for (let n = 1; n <= 5; n++) {
    pi.registerShortcut(`alt+${n}`, {
      description: `删除队列第${n}条消息`,
      handler: async (ctx) => {
        if (deleteAtIndex(ctx, n)) {
          tuiRef?.requestRender();
        } else {
          ctx.ui.notify(`队列中没有第${n}条消息`, "warning");
        }
      },
    });
  }

  // ---- Shortcut: Alt+D — delete the oldest queued message ----
  pi.registerShortcut("alt+d", {
    description: "删除队列中最旧（最靠前）的消息",
    handler: async (ctx) => {
      if (deleteOldest(ctx)) {
        tuiRef?.requestRender();
      } else {
        ctx.ui.notify("队列为空，没有可删除的消息", "warning");
      }
    },
  });

  // ---- Shortcut: Alt+Shift+D — delete the newest queued message ----
  pi.registerShortcut("alt+shift+d", {
    description: "删除队列中最新加入（最靠后）的消息",
    handler: async (ctx) => {
      if (deleteNewest(ctx)) {
        tuiRef?.requestRender();
      } else {
        ctx.ui.notify("队列为空，没有可删除的消息", "warning");
      }
    },
  });
}
