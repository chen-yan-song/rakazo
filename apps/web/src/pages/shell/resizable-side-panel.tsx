import { t } from "@lingui/core/macro";
import type { CSSProperties, PointerEvent, ReactNode } from "react";
import { useEffect, useRef, useState } from "react";
import { useEventListener } from "../../lib/use-event-listener";
import { shouldIgnoreDismissEscape } from "./shell-shortcuts";
import { useBotsSidebarWidth } from "./sidebar/sidebar-layout";

const STORAGE_KEY = "rakazo:right-panel-width";
const CHANGES_STORAGE_KEY = "rakazo:changes-panel-width";
const MIN_WIDTH = 320;
const DEFAULT_WIDTH = 384;
const CHANGES_DEFAULT_WIDTH = 720;
const ABSOLUTE_MAX = 1000;
const CHANGES_ABSOLUTE_MAX = 1400;
const MIN_CHAT_WIDTH = 320;
const MD_BREAKPOINT = 768;
const MOBILE_PANEL_MAX_WIDTH = 384; // Matches max-w-[384px] below.
const MAX_VISIBLE_CHAT_WIDTH = 48;

function maximumWidth(
  reservedLeadingPx: number,
  viewportWidth = window.innerWidth,
  absoluteMax = ABSOLUTE_MAX,
) {
  return Math.max(
    MIN_WIDTH,
    Math.min(absoluteMax, viewportWidth - reservedLeadingPx - MIN_CHAT_WIDTH),
  );
}

function readPreferredWidth(storageKey = STORAGE_KEY, defaultWidth = DEFAULT_WIDTH, absoluteMax = ABSOLUTE_MAX) {
  try {
    const saved = Number(localStorage.getItem(storageKey));
    if (saved >= MIN_WIDTH) return Math.min(absoluteMax, saved);
  } catch {
    /* Storage may be disabled. */
  }
  return defaultWidth;
}

export function ResizableSidePanel({
  open,
  panel,
  children,
  onCoversChat,
  onOverlays,
  onEscape,
}: {
  open: boolean;
  panel: string;
  /** Tells the shell when the open panel covers nearly all of the chat, so it can make the chat inert. */
  onCoversChat?: (covers: boolean) => void;
  /** Tells the shell when the open panel floats over the chat instead of sitting beside it. */
  onOverlays?: (overlays: boolean) => void;
  /** Closes the panel on Escape; left out for panels that may hold unsaved input. */
  onEscape?: () => void;
  children: ReactNode;
}) {
  const isChanges = panel === "changes";
  const storageKey = isChanges ? CHANGES_STORAGE_KEY : STORAGE_KEY;
  const absoluteMax = isChanges ? CHANGES_ABSOLUTE_MAX : ABSOLUTE_MAX;
  const reservedLeadingPx = useBotsSidebarWidth();
  const [preferredWidth, setPreferredWidth] = useState(() =>
    readPreferredWidth(
      isChanges ? CHANGES_STORAGE_KEY : STORAGE_KEY,
      isChanges ? CHANGES_DEFAULT_WIDTH : DEFAULT_WIDTH,
      isChanges ? CHANGES_ABSOLUTE_MAX : ABSOLUTE_MAX,
    ),
  );
  const [viewportWidth, setViewportWidth] = useState(() => window.innerWidth);
  const maxWidth = maximumWidth(reservedLeadingPx, viewportWidth, absoluteMax);
  const overlay = viewportWidth - reservedLeadingPx < MIN_CHAT_WIDTH + MIN_WIDTH;
  const [dragging, setDragging] = useState(false);
  const panelRef = useRef<HTMLElement>(null);
  const drag = useRef<{ x: number; width: number; direction: number } | null>(null);
  const width = Math.max(MIN_WIDTH, Math.min(maxWidth, preferredWidth));

  // 切换面板类型时加载各自的宽度记忆（审查面板默认更宽，方便左右分栏）。
  useEffect(() => {
    setPreferredWidth(
      readPreferredWidth(
        isChanges ? CHANGES_STORAGE_KEY : STORAGE_KEY,
        isChanges ? CHANGES_DEFAULT_WIDTH : DEFAULT_WIDTH,
        isChanges ? CHANGES_ABSOLUTE_MAX : ABSOLUTE_MAX,
      ),
    );
  }, [isChanges]);

  useEffect(() => {
    try {
      localStorage.setItem(storageKey, String(preferredWidth));
    } catch {
      /* Storage may be disabled. */
    }
  }, [preferredWidth, storageKey]);

  useEffect(() => {
    setViewportWidth(window.innerWidth);
  }, []);

  const belowMd = viewportWidth < MD_BREAKPOINT;
  const chatWidth = belowMd ? viewportWidth : viewportWidth - reservedLeadingPx;
  const panelWidth = belowMd ? Math.min(viewportWidth, MOBILE_PANEL_MAX_WIDTH) : width;
  const opener = useRef<Element | null>(null);
  useEffect(() => {
    if (open) {
      opener.current = document.activeElement;
      return () => {
        // The panel is gone by now, so focus left inside it has fallen back to the page.
        const focused = document.activeElement;
        const target = opener.current;
        opener.current = null;
        if (
          target instanceof HTMLElement &&
          target !== document.body &&
          target.isConnected &&
          (!focused || focused === document.body || panelRef.current?.contains(focused))
        )
          target.focus({ preventScroll: true });
      };
    }
  }, [open]);
  useEventListener(open && onEscape ? document : null, "keydown", (event) => {
    if (!onEscape || shouldIgnoreDismissEscape(event)) return;
    const focused = document.activeElement;
    if (focused && focused !== document.body && !panelRef.current?.contains(focused)) {
      const controls = focused.getAttribute("aria-controls");
      if (!controls || !panelRef.current?.contains(document.getElementById(controls))) return;
    }
    event.preventDefault();
    onEscape();
  });
  const covering = open && overlay && chatWidth - panelWidth < MAX_VISIBLE_CHAT_WIDTH;
  useEffect(() => {
    if (!covering) return;
    const focused = document.activeElement;
    if (!focused || focused === document.body || focused.closest('[data-space-switch="main"]')) {
      panelRef.current?.focus({ preventScroll: true });
    }
  }, [covering]);
  useEffect(() => {
    onCoversChat?.(covering);
    return () => onCoversChat?.(false);
  }, [covering, onCoversChat]);
  const overlays = open && overlay;
  useEffect(() => {
    onOverlays?.(overlays);
    return () => onOverlays?.(false);
  }, [overlays, onOverlays]);
  useEventListener(window, "resize", () => setViewportWidth(window.innerWidth));

  function stopDrag(event: PointerEvent<HTMLHRElement>) {
    drag.current = null;
    setDragging(false);
    if (event.currentTarget.hasPointerCapture(event.pointerId))
      event.currentTarget.releasePointerCapture(event.pointerId);
  }

  function setWidthFromUser(next: number) {
    setPreferredWidth(
      Math.max(MIN_WIDTH, Math.min(maximumWidth(reservedLeadingPx, window.innerWidth, absoluteMax), next)),
    );
  }

  return (
    <aside
      ref={panelRef}
      tabIndex={-1}
      data-testid="side-panel"
      data-panel={panel}
      data-overlay={overlay || undefined}
      style={{ "--panel-width": `${width}px` } as CSSProperties}
      className={`absolute inset-y-0 end-0 z-20 flex min-h-0 shrink-0 flex-col overflow-hidden bg-background focus:outline-none ${overlay ? "md:absolute" : "md:relative"} ${dragging ? "" : "transition-[width] duration-150 ease-out motion-reduce:transition-none"} ${open ? "w-full max-w-[384px] border-s border-sidebar-border md:w-(--panel-width) md:max-w-none" : "pointer-events-none w-0"}`}
    >
      {open ? (
        <hr
          tabIndex={0}
          aria-label={t`Resize panel`}
          aria-orientation="vertical"
          aria-valuemin={MIN_WIDTH}
          aria-valuemax={maxWidth}
          aria-valuenow={Math.round(width)}
          className={`absolute inset-y-0 start-0 z-30 m-0 hidden h-full w-2 touch-none cursor-col-resize border-0 bg-transparent hover:bg-border focus-visible:bg-border focus-visible:outline-none ${overlay ? "" : "md:block"}`}
          onPointerDown={(event) => {
            if (event.button !== 0) return;
            event.preventDefault();
            event.currentTarget.setPointerCapture(event.pointerId);
            drag.current = {
              x: event.clientX,
              width,
              direction: document.documentElement.dir === "rtl" ? -1 : 1,
            };
            setDragging(true);
          }}
          onPointerMove={(event) => {
            if (drag.current)
              setWidthFromUser(
                drag.current.width + (drag.current.x - event.clientX) * drag.current.direction,
              );
          }}
          onPointerUp={stopDrag}
          onPointerCancel={stopDrag}
          onLostPointerCapture={() => {
            drag.current = null;
            setDragging(false);
          }}
          onKeyDown={(event) => {
            const direction = document.documentElement.dir === "rtl" ? -1 : 1;
            if (event.key === "ArrowLeft" || event.key === "ArrowRight") {
              event.preventDefault();
              setWidthFromUser(width + (event.key === "ArrowLeft" ? 32 : -32) * direction);
            } else if (event.key === "Home") {
              event.preventDefault();
              setWidthFromUser(MIN_WIDTH);
            } else if (event.key === "End") {
              event.preventDefault();
              setWidthFromUser(maximumWidth(reservedLeadingPx, window.innerWidth, absoluteMax));
            }
          }}
        />
      ) : null}
      {children}
    </aside>
  );
}
