import type { ThreadMessage } from "@rakazo/contracts";
import type { RefObject } from "react";
import { useEffect, useMemo, useRef, useState } from "react";

export type TurnEntry = {
  id: string;
  index: number;
  prompt: string;
  replyPreview: string;
  timeLabel: string;
  createdAtMs: number;
  imageCount: number;
};

export type SessionBarGroup = {
  kind: "session";
  id: string;
  title: string;
  dateRangeLabel: string;
  turns: TurnEntry[];
};

export type MinimapNode = { kind: "dot"; turn: TurnEntry } | SessionBarGroup;

const WEEKDAYS_ZH = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
const SESSION_GAP_MS = 2 * 60 * 60 * 1000;
const DEFAULT_RECENT_DOT_COUNT = 19;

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

function messageImageCount(message: ThreadMessage): number {
  let count = 0;
  for (const block of message.blocks) {
    if (block.kind === "image") count += 1;
  }
  return count;
}

function formatTimeHHMM(date: Date): string {
  if (Number.isNaN(date.getTime())) return "";
  return `${String(date.getHours()).padStart(2, "0")}:${String(date.getMinutes()).padStart(2, "0")}`;
}

function formatSessionDateRange(firstMs: number, lastMs: number): string {
  const start = new Date(firstMs);
  const end = new Date(lastMs);
  if (Number.isNaN(start.getTime())) return "";
  const day = `${start.getMonth() + 1}月${start.getDate()}日${WEEKDAYS_ZH[start.getDay()] ?? ""}`;
  const startHHMM = formatTimeHHMM(start);
  const endHHMM = formatTimeHHMM(end);
  if (!endHHMM || startHHMM === endHHMM) return `${day}, ${startHHMM}`;
  return `${day}, ${startHHMM} – ${endHHMM}`;
}

/** 提取每轮用户提问及对应的 Bot 回复摘要，供左侧圆点/竖条导航与悬停预览。 */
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
    const date = new Date(msg.createdAt);
    const imageCount = messageImageCount(msg);
    const rawPrompt = messagePlainText(msg);
    const prompt = rawPrompt
      ? imageCount > 0
        ? `${rawPrompt} (${imageCount} 张图片)`
        : rawPrompt
      : imageCount > 0
        ? `(${imageCount} 张图片)`
        : "（非文本消息）";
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
      timeLabel: formatTimeHHMM(date),
      createdAtMs: Number.isNaN(date.getTime()) ? 0 : date.getTime(),
      imageCount,
    });
  }
  return turns;
}

/**
 * 构建左侧导航节点：
 * - 较早的历史轮次（超出最近 `recentDotCount` 条的部分）按时间间隔（>2 小时或跨天）归组为「竖条」；
 * - 最近的轮次以「小圆点」逐条展示（默认保留最近 19 轮，与参考交互保持一致）。
 */
export function buildMinimapNodes(
  turns: readonly TurnEntry[],
  recentDotCount = DEFAULT_RECENT_DOT_COUNT,
): MinimapNode[] {
  if (turns.length <= recentDotCount) {
    return turns.map((turn) => ({ kind: "dot", turn }));
  }

  const splitIndex = turns.length - recentDotCount;
  const older = turns.slice(0, splitIndex);
  const recent = turns.slice(splitIndex);

  const nodes: MinimapNode[] = [];
  let bucket: TurnEntry[] = [];

  const flushBucket = () => {
    if (bucket.length === 0) return;
    const first = bucket[0]!;
    const last = bucket.at(-1)!;
    const range = formatSessionDateRange(first.createdAtMs, last.createdAtMs);
    nodes.push({
      kind: "session",
      id: `session:${first.id}`,
      title: first.prompt,
      dateRangeLabel: `${range} · ${bucket.length} 轮`,
      turns: [...bucket],
    });
    bucket = [];
  };

  for (const turn of older) {
    const prev = bucket.at(-1);
    if (prev) {
      const prevDay = new Date(prev.createdAtMs).toDateString();
      const curDay = new Date(turn.createdAtMs).toDateString();
      const gap = Math.abs(turn.createdAtMs - prev.createdAtMs);
      if (prevDay !== curDay || gap > SESSION_GAP_MS) {
        flushBucket();
      }
    }
    bucket.push(turn);
  }
  flushBucket();

  for (const turn of recent) {
    nodes.push({ kind: "dot", turn });
  }
  return nodes;
}

/**
 * 对话左侧「轮次与历史会话导航轨道（Turn Minimap）」：
 * - 近期轮次渲染为小圆点，悬停弹出单轮标题、回复摘要、序号与时间；
 * - 更早的历史轮次按时间间隔聚合为小竖条，悬停弹出历史会话清单卡片（可点击任意一行直达！）。
 */
export function TurnMinimap({
  messages,
  scrollRef,
}: {
  messages: readonly ThreadMessage[];
  scrollRef: RefObject<HTMLDivElement | null>;
}) {
  const turns = useMemo(() => buildTurnEntries(messages), [messages]);
  const nodes = useMemo(() => buildMinimapNodes(turns), [turns]);
  const [activeId, setActiveId] = useState<string>(() => turns.at(-1)?.id ?? "");
  const [hoveredKey, setHoveredKey] = useState<string | null>(null);
  const [hoveredOffsetY, setHoveredOffsetY] = useState(0);
  const railRef = useRef<HTMLDivElement>(null);
  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearCloseTimer = () => {
    if (closeTimerRef.current) {
      clearTimeout(closeTimerRef.current);
      closeTimerRef.current = null;
    }
  };

  const scheduleClose = () => {
    clearCloseTimer();
    closeTimerRef.current = setTimeout(() => setHoveredKey(null), 160);
  };

  useEffect(() => () => clearCloseTimer(), []);

  // 实时跟踪当前视口最接近上三分之一的轮次（rAF 节流）。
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

  const hoveredNode = hoveredKey
    ? nodes.find((node) => (node.kind === "dot" ? node.turn.id : node.id) === hoveredKey)
    : null;

  function updateAnchor(el: HTMLElement, key: string) {
    clearCloseTimer();
    setHoveredKey(key);
    const railRect = railRef.current?.getBoundingClientRect();
    const itemRect = el.getBoundingClientRect();
    if (railRect) {
      setHoveredOffsetY(itemRect.top - railRect.top + itemRect.height / 2);
    }
  }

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
      onMouseEnter={clearCloseTimer}
      onMouseLeave={scheduleClose}
      className="pointer-events-auto absolute start-1.5 top-1/2 z-20 hidden -translate-y-1/2 flex-col items-center py-2 md:flex"
    >
      <div className="flex flex-col items-center gap-[5px]">
        {nodes.map((node) => {
          if (node.kind === "session") {
            const isActiveGroup = node.turns.some((turn) => turn.id === activeId);
            const isHovered = hoveredKey === node.id;
            return (
              <button
                key={node.id}
                type="button"
                data-testid="turn-minimap-session-bar"
                data-active={isActiveGroup || undefined}
                aria-label={`历史会话：${node.title}（${node.turns.length} 轮）`}
                onClick={() => jumpToTurn(node.turns[0]!.id)}
                onMouseEnter={(event) => updateAnchor(event.currentTarget, node.id)}
                onFocus={(event) => updateAnchor(event.currentTarget, node.id)}
                onBlur={scheduleClose}
                className="flex h-[12px] w-4 shrink-0 cursor-pointer items-center justify-center rounded-full outline-none focus-visible:ring-1 focus-visible:ring-ring"
              >
                <span
                  className={`block h-[12px] rounded-full transition-all duration-150 ${
                    isActiveGroup
                      ? "w-[6px] bg-foreground"
                      : isHovered
                        ? "w-[6px] bg-foreground/85"
                        : "w-[4px] bg-muted-foreground/40 hover:bg-foreground/75"
                  }`}
                />
              </button>
            );
          }

          const { turn } = node;
          const isCurrent = turn.id === activeId;
          const isHovered = hoveredKey === turn.id;
          return (
            <button
              key={turn.id}
              type="button"
              data-testid="turn-minimap-dot"
              data-active={isCurrent || undefined}
              aria-label={`跳转到第 ${turn.index} 轮：${turn.prompt}`}
              onClick={() => jumpToTurn(turn.id)}
              onMouseEnter={(event) => updateAnchor(event.currentTarget, turn.id)}
              onFocus={(event) => updateAnchor(event.currentTarget, turn.id)}
              onBlur={scheduleClose}
              className="group/dot flex h-[6px] w-4 shrink-0 cursor-pointer items-center justify-center rounded-full outline-none focus-visible:ring-1 focus-visible:ring-ring"
            >
              <span
                className={`block shrink-0 rounded-full transition-all duration-150 ${
                  isCurrent
                    ? "size-[6px] bg-foreground"
                    : isHovered
                      ? "h-[8px] w-[6px] bg-foreground/80"
                      : "size-[6px] bg-muted-foreground/45 group-hover/dot:bg-foreground/75"
                }`}
              />
            </button>
          );
        })}
      </div>

      {hoveredNode?.kind === "session" ? (
        <div
          data-testid="turn-minimap-session-tooltip"
          style={{ top: `${hoveredOffsetY}px` }}
          onMouseEnter={clearCloseTimer}
          onMouseLeave={scheduleClose}
          className="pointer-events-auto absolute start-6 w-80 -translate-y-1/2 rounded-xl border border-border/80 bg-popover/95 px-3.5 py-3 text-left shadow-xl backdrop-blur"
        >
          <div className="line-clamp-2 text-[13px] font-semibold leading-snug text-foreground">
            {hoveredNode.title}
          </div>
          <div className="mt-1 text-[11px] text-muted-foreground/85">
            {hoveredNode.dateRangeLabel}
          </div>
          <div className="mt-2.5 max-h-56 space-y-1 overflow-y-auto">
            {hoveredNode.turns.map((turn) => (
              <button
                key={turn.id}
                type="button"
                data-testid="turn-minimap-session-item"
                onClick={() => {
                  jumpToTurn(turn.id);
                  setHoveredKey(null);
                }}
                className={`flex w-full cursor-pointer items-baseline gap-2.5 rounded-md px-1.5 py-1 text-left text-[12px] transition-colors hover:bg-muted/60 ${
                  turn.id === activeId ? "bg-muted/50 text-foreground" : "text-muted-foreground"
                }`}
              >
                <span className="shrink-0 font-mono text-[11px] tabular-nums text-muted-foreground/70">
                  {turn.timeLabel}
                </span>
                <span className="min-w-0 flex-1 truncate text-foreground/90">{turn.prompt}</span>
              </button>
            ))}
          </div>
        </div>
      ) : hoveredNode?.kind === "dot" ? (
        <div
          data-testid="turn-minimap-tooltip"
          style={{ top: `${hoveredOffsetY}px` }}
          className="pointer-events-none absolute start-6 w-72 -translate-y-1/2 rounded-xl border border-border/80 bg-popover/95 px-3.5 py-2.5 text-left shadow-xl backdrop-blur"
        >
          <div className="truncate text-[13px] font-semibold text-foreground">
            {hoveredNode.turn.prompt}
          </div>
          {hoveredNode.turn.replyPreview ? (
            <div className="mt-1 line-clamp-3 text-[12px] leading-relaxed text-muted-foreground">
              {hoveredNode.turn.replyPreview}
            </div>
          ) : null}
          <div className="mt-2 flex items-center justify-between text-[11px] tabular-nums text-muted-foreground/80">
            <span>
              {hoveredNode.turn.index}/{turns.length}
            </span>
            <span>{hoveredNode.turn.timeLabel}</span>
          </div>
        </div>
      ) : null}
    </div>
  );
}
