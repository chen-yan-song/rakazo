// @vitest-environment jsdom

import type { ThreadMessage } from "@rakazo/contracts";
import { createRef } from "react";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { describe, expect, it, vi } from "vitest";
import { buildTurnEntries, TurnMinimap } from "./TurnMinimap";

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

      // 聚焦/悬停第一个圆点弹出预览气泡（标题 + 回复摘要 + 1/2）。
      flushSync(() => dots[0]?.focus());
      const tooltip = container.querySelector('[data-testid="turn-minimap-tooltip"]');
      expect(tooltip?.textContent).toContain("支持自己定义左右的宽度吗");
      expect(tooltip?.textContent).toContain("两处都支持拖拽调整。");
      expect(tooltip?.textContent).toContain("1/2");

      // 点击圆点平滑滚动定位。
      flushSync(() => dots[0]?.click());
      expect(scrollIntoView).toHaveBeenCalledWith({ behavior: "smooth", block: "start" });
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
