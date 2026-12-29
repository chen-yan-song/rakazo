// @vitest-environment jsdom

import type { ThreadMessage } from "@rakazo/contracts";
import { createRef } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { buildMinimapNodes, buildTurnEntries, TurnMinimap } from "./TurnMinimap";

function msg(
  id: string,
  seq: number,
  role: "user" | "bot",
  text: string,
  extra?: Partial<ThreadMessage>,
): ThreadMessage {
  return {
    id,
    threadId: "t-1",
    seq,
    role,
    blocks: [{ kind: "text", text }],
    createdAt: "2026-12-29T09:14:00.000Z",
    ...extra,
  };
}

describe("TurnMinimap", () => {
  it("builds turn entries paired with matching bot replies", () => {
    const turns = buildTurnEntries([
      msg("u1", 1, "user", "支持自己定义左右的宽度吗"),
      msg("b1", 2, "bot", "嘿，我的朋友：**两处宽度**都支持拖拽调整。", { sourceMessageId: "u1" }),
      msg("u2", 3, "user", "不要缓存"),
      msg("b2", 4, "bot", "已去掉前后端全部缓存。", { sourceMessageId: "u2" }),
    ]);
    expect(turns).toHaveLength(2);
    expect(turns[0]?.prompt).toBe("支持自己定义左右的宽度吗");
    expect(turns[0]?.replyPreview).toBe("嘿，我的朋友：两处宽度都支持拖拽调整。");
    expect(turns[0]?.index).toBe(1);
    expect(turns[1]?.index).toBe(2);
  });

  it("groups older turns by time gap into session bars and keeps recent turns as dots", () => {
    const base = new Date("2026-12-11T11:39:00.000Z").getTime();
    const msgs: ThreadMessage[] = [];
    // 前 5 条为 12月11日同一会话
    for (let i = 0; i < 5; i += 1) {
      msgs.push(
        msg(`old-${i}`, i + 1, "user", `旧问题 ${i}`, {
          createdAt: new Date(base + i * 10 * 60_000).toISOString(),
        }),
      );
    }
    // 紧接着 19 条为最新会话（12月29日）
    const recentBase = new Date("2026-12-29T09:00:00.000Z").getTime();
    for (let i = 0; i < 19; i += 1) {
      msgs.push(
        msg(`new-${i}`, 10 + i, "user", `新问题 ${i}`, {
          createdAt: new Date(recentBase + i * 5 * 60_000).toISOString(),
        }),
      );
    }
    const nodes = buildMinimapNodes(buildTurnEntries(msgs));
    expect(nodes[0]?.kind).toBe("session");
    if (nodes[0]?.kind === "session") {
      expect(nodes[0].turns).toHaveLength(5);
      expect(nodes[0].dateRangeLabel).toContain("5 轮");
    }
    expect(nodes.filter((node) => node.kind === "dot")).toHaveLength(19);
  });

  it("renders dots, shows hover preview card, and scrolls smoothly on click", () => {
    const scrollContainer = document.createElement("div");
    const targetEl = document.createElement("div");
    targetEl.setAttribute("data-message-id", "u1");
    const scrollIntoView = vi.fn();
    targetEl.scrollIntoView = scrollIntoView;
    scrollContainer.append(targetEl);
    const ref = createRef<HTMLDivElement>();
    Object.defineProperty(ref, "current", { value: scrollContainer });

    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    try {
      flushSync(() =>
        root.render(
          <TurnMinimap
            scrollRef={ref}
            messages={[
              msg("u1", 1, "user", "支持自己定义左右的宽度吗"),
              msg("b1", 2, "bot", "两处都支持拖拽调整。", { sourceMessageId: "u1" }),
              msg("u2", 3, "user", "不要缓存"),
              msg("b2", 4, "bot", "已去掉全部缓存。", { sourceMessageId: "u2" }),
            ]}
          />,
        ),
      );
      const dots = container.querySelectorAll<HTMLButtonElement>('[data-testid="turn-minimap-dot"]');
      expect(dots).toHaveLength(2);

      flushSync(() => dots[0]?.focus());
      const tooltip = container.querySelector('[data-testid="turn-minimap-tooltip"]');
      expect(tooltip?.textContent).toContain("支持自己定义左右的宽度吗");
      expect(tooltip?.textContent).toContain("两处都支持拖拽调整。");
      expect(tooltip?.textContent).toContain("1/2");

      flushSync(() => dots[0]?.click());
      expect(scrollIntoView).toHaveBeenCalledWith({ behavior: "smooth", block: "start" });
    } finally {
      root.unmount();
      container.remove();
    }
  });

  it("renders session bars, opens checklist tooltip, and jumps to clicked turn", () => {
    const base = new Date("2026-12-11T11:39:00.000Z").getTime();
    const msgs: ThreadMessage[] = [];
    for (let i = 0; i < 3; i += 1) {
      msgs.push(
        msg(`old-${i}`, i + 1, "user", `旧问题 ${i}`, {
          createdAt: new Date(base + i * 10 * 60_000).toISOString(),
          ...(i === 1
            ? {
                blocks: [
                  { kind: "text", text: "旧问题 1" },
                  { kind: "image", artifactId: "a1", mimeType: "image/png", name: "shot.png" },
                ],
              }
            : {}),
        }),
      );
    }
    const recentBase = new Date("2026-12-29T09:00:00.000Z").getTime();
    for (let i = 0; i < 19; i += 1) {
      msgs.push(
        msg(`new-${i}`, 10 + i, "user", `新问题 ${i}`, {
          createdAt: new Date(recentBase + i * 5 * 60_000).toISOString(),
        }),
      );
    }

    const scrollContainer = document.createElement("div");
    const targetEl = document.createElement("div");
    targetEl.setAttribute("data-message-id", "old-1");
    const scrollIntoView = vi.fn();
    targetEl.scrollIntoView = scrollIntoView;
    scrollContainer.append(targetEl);
    const ref = createRef<HTMLDivElement>();
    Object.defineProperty(ref, "current", { value: scrollContainer });

    const container = document.createElement("div");
    document.body.append(container);
    const root = createRoot(container);
    try {
      flushSync(() => root.render(<TurnMinimap scrollRef={ref} messages={msgs} />));
      const bar = container.querySelector<HTMLButtonElement>(
        '[data-testid="turn-minimap-session-bar"]',
      );
      expect(bar).not.toBeNull();

      flushSync(() => bar?.focus());
      const tooltip = container.querySelector('[data-testid="turn-minimap-session-tooltip"]');
      expect(tooltip?.textContent).toContain("3 轮");
      expect(tooltip?.textContent).toContain("旧问题 1 (1 张图片)");

      const items = tooltip?.querySelectorAll<HTMLButtonElement>(
        '[data-testid="turn-minimap-session-item"]',
      );
      expect(items).toHaveLength(3);
      flushSync(() => items?.[1]?.click());
      expect(scrollIntoView).toHaveBeenCalledWith({ behavior: "smooth", block: "start" });
      expect(container.querySelector('[data-testid="turn-minimap-session-tooltip"]')).toBeNull();
    } finally {
      root.unmount();
      container.remove();
    }
  });

  it("hides when fewer than 2 user turns exist", () => {
    const ref = createRef<HTMLDivElement>();
    const container = document.createElement("div");
    const root = createRoot(container);
    flushSync(() =>
      root.render(<TurnMinimap scrollRef={ref} messages={[msg("u1", 1, "user", "你好")]} />),
    );
    expect(container.querySelector('[data-testid="turn-minimap"]')).toBeNull();
    root.unmount();
  });
});
