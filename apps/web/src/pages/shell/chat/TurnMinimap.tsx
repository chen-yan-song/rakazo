import type { ThreadMessage } from "@rakazo/contracts";
import type { RefObject } from "react";
import { useEffect, useMemo, useRef, useState } from "react";

type TurnEntry = {
  id: string;
  index: number;
  prompt: string;
  replyPreview: string;
  timeLabel: string;
};

/** 去除常见 Markdown 标记，生成适合气泡预览的干净纯文本。 */
function stripSimpleMarkdown(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/[*_`>#~]/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function messagePlainText(message: ThreadMessage): string {
  const parts: string[] = [];
  for (const block of message.blocks) {
    if (block.kind === "text" && block.text) parts.push(block.text);
  }
  return stripSimpleMarkdown(parts.join(" "));
}

function formatTimeHHMM(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  const hh = String(date.getHours()).padStart(2, "0");
  const mm = String(date.getMinutes()).padStart(2, "0");
  return `${hh}:${mm}`;
}

/** 提取每轮用户提问及对应的 Bot 回复摘要，供左侧圆点轨道导航与悬停预览。 */
export function buildTurnEntries(messages: readonly ThreadMessage[]): TurnEntry[] {
  const replyBySource = new Map<string, string>();
  for (const msg of messages) {
    if (msg.role !== "bot") continue;
    const text = messagePlainText(msg);
    if (!text) continue;
    const key = msg.sourceMessageId ?? msg.replyToMessageId;
    if (key && !replyBySource.has(key)) {
      replyBySource.set(key, text);
    }
  }

  const turns: TurnEntry[] = [];
  for (let i = 0; i < messages.length; i += 1) {
    const msg = messages[i]!;
    if (msg.role !== "user") continue;
    const prompt = messagePlainText(msg) || "（附件或非文本消息）";
    let replyPreview = replyBySource.get(msg.id) ?? "";
    if (!replyPreview) {
      for (let j = i + 1; j < messages.length; j += 1) {
        const next = messages[j]!;
        if (next.role === "user") break;
        if (next.role === "bot") {
          const text = messagePlainText(next);
          if (text) {
            replyPreview = text;
            break;
          }
        }
      }
    }
    turns.push({
      id: msg.id,
      index: turns.length + 1,
      prompt: prompt.slice(0, 80),
      replyPreview: replyPreview.slice(0, 140),
      timeLabel: formatTimeHHMM(msg.createdAt),
    });
  }
  return turns;
}

const MAX_VISIBLE_DOTS = 24;

/**
 * 对话左侧「轮次导航小圆点轨道（Turn Minimap）」：
 * - 实时高亮当前滚动视野所在的提问轮次；
 * - 悬停圆点弹出暗色预览卡片（提问标题、回复摘要、序号与时间）；
 * - 点击圆点平滑跳转定位到对应消息。
 */
export function TurnMinimap({
  messages,
  scrollRef,
}: {
  messages: readonly ThreadMessage[];
  scrollRef: RefObject<HTMLDivElement | null>;
}) {
  const turns = useMemo(() => buildTurnEntries(messages), [messages]);
  const [activeId, setActiveId] = useState<string>(() => turns.at(-1)?.id ?? "");
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [hoveredOffsetY, setHoveredOffsetY] = useState(0);
  const railRef = useRef<HTMLDivElement>(null);

  // 实时跟踪当前视口最接近上三分之一的轮次圆点（rAF 节流）。
  useEffect(() => {
    const container = scrollRef.current;
    if (!container || turns.length < 2) return;
    let raf = 0;

    const updateActive = () => {
      raf = 0;
      const containerRect = container.getBoundingClientRect();
      const targetY = containerRect.top + containerRect.height * 0.35;
      let bestId = turns[0]!.id;
      let bestDistance = Number.POSITIVE_INFINITY;
      let passedLast: string | null = null;

      for (const turn of turns) {
        const el = container.querySelector<HTMLElement>(
          `[data-message-id="${CSS.escape(turn.id)}"]`,
        );
        if (!el) continue;
        const rect = el.getBoundingClientRect();
        if (rect.top <= targetY) passedLast = turn.id;
        const dist = Math.abs(rect.top - targetY);
        if (dist < bestDistance) {
          bestDistance = dist;
          bestId = turn.id;
        }
      }
      setActiveId(passedLast ?? bestId);
    };

    const onScroll = () => {
      if (raf) return;
      raf = requestAnimationFrame(updateActive);
    };

    updateActive();
    container.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      if (raf) cancelAnimationFrame(raf);
      container.removeEventListener("scroll", onScroll);
    };
  }, [scrollRef, turns]);

  if (turns.length < 2) return null;

  const activeIndex = Math.max(
    0,
    turns.findIndex((turn) => turn.id === activeId),
  );

  // 当轮次超过 MAX_VISIBLE_DOTS 时，仅显示围绕当前轮次的窗口节点，保持轨道紧凑美观。
  let windowStart = 0;
  let windowEnd = turns.length;
  if (turns.length > MAX_VISIBLE_DOTS) {
    const half = Math.floor(MAX_VISIBLE_DOTS / 2);
    windowStart = Math.max(0, activeIndex - half);
    windowEnd = Math.min(turns.length, windowStart + MAX_VISIBLE_DOTS);
    if (windowEnd - windowStart < MAX_VISIBLE_DOTS) {
      windowStart = Math.max(0, windowEnd - MAX_VISIBLE_DOTS);
    }
  }
  const visibleTurns = turns.slice(windowStart, windowEnd);
  const hoveredTurn = hoveredId ? turns.find((turn) => turn.id === hoveredId) : null;

  function jumpToTurn(turnId: string) {
    const container = scrollRef.current;
    if (!container) return;
    const el = container.querySelector<HTMLElement>(
      `[data-message-id="${CSS.escape(turnId)}"]`,
    );
    if (!el) return;
    setActiveId(turnId);
    el.scrollIntoView({ behavior: "smooth", block: "start" });
  }

  return (
    <div
      ref={railRef}
      data-testid="turn-minimap"
      aria-label="对话轮次导航"
      onMouseLeave={() => setHoveredId(null)}
      className="pointer-events-auto absolute start-1.5 top-1/2 z-20 hidden -translate-y-1/2 flex-col items-center py-2 md:flex"
    >
      <div className="flex flex-col items-center gap-[7px]">
        {visibleTurns.map((turn, offset) => {
          const isCurrent = turn.id === activeId;
          const isHovered = turn.id === hoveredId;
          const globalIdx = windowStart + offset;
          const distanceFromActive = Math.abs(globalIdx - activeIndex);
          const isCompressedEdge =
            turns.length > 14 &&
            distanceFromActive >= 6 &&
            (offset === 0 || offset === visibleTurns.length - 1 || offset === 1 || offset === visibleTurns.length - 2);

          return (
            <button
              key={turn.id}
              type="button"
              data-testid="turn-minimap-dot"
              data-active={isCurrent || undefined}
              aria-label={`跳转到第 ${turn.index} 轮：${turn.prompt}`}
              onClick={() => jumpToTurn(turn.id)}
              onMouseEnter={(event) => {
                setHoveredId(turn.id);
                const railRect = railRef.current?.getBoundingClientRect();
                const dotRect = event.currentTarget.getBoundingClientRect();
                if (railRect) {
                  setHoveredOffsetY(dotRect.top - railRect.top + dotRect.height / 2);
                }
              }}
              onFocus={(event) => {
                setHoveredId(turn.id);
                const railRect = railRef.current?.getBoundingClientRect();
                const dotRect = event.currentTarget.getBoundingClientRect();
                if (railRect) {
                  setHoveredOffsetY(dotRect.top - railRect.top + dotRect.height / 2);
                }
              }}
              onBlur={() => setHoveredId(null)}
              className="group/dot flex cursor-pointer items-center justify-center rounded-full p-0.5 outline-none focus-visible:ring-1 focus-visible:ring-ring"
            >
              <span
                className={`block rounded-full transition-all duration-150 ${
                  isCurrent
                    ? "size-[7px] bg-foreground shadow-[0_0_6px_rgba(255,255,255,0.45)]"
                    : isHovered
                      ? "size-[6px] bg-foreground/80"
                      : isCompressedEdge
                        ? "h-2.5 w-[3px] bg-muted-foreground/35"
                        : "size-[5px] bg-muted-foreground/45 group-hover/dot:bg-foreground/75"
                }`}
              />
            </button>
          );
        })}
      </div>

      {hoveredTurn ? (
        <div
          data-testid="turn-minimap-tooltip"
          style={{ top: `${hoveredOffsetY}px` }}
          className="pointer-events-none absolute start-6 w-72 -translate-y-1/2 rounded-xl border border-border/80 bg-popover/95 px-3.5 py-2.5 text-left shadow-xl backdrop-blur"
        >
          <div className="truncate text-[13px] font-semibold text-foreground">
            {hoveredTurn.prompt}
          </div>
          {hoveredTurn.replyPreview ? (
            <div className="mt-1 line-clamp-3 text-[12px] leading-relaxed text-muted-foreground">
              {hoveredTurn.replyPreview}
            </div>
          ) : null}
          <div className="mt-2 flex items-center justify-between text-[11px] tabular-nums text-muted-foreground/80">
            <span>
              {hoveredTurn.index}/{turns.length}
            </span>
            <span>{hoveredTurn.timeLabel}</span>
          </div>
        </div>
      ) : null}
    </div>
  );
}
