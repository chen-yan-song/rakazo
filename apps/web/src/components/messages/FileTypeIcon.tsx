import { FileCode2, FileText, Languages } from "lucide-react";

/** 按文件扩展名渲染轻量彩色微图标，供时间线、变更汇总卡片与审查面板复用。 */
export function FileTypeBadge({ ext }: { ext: string }) {
  const lower = ext.toLowerCase();
  if (lower === "tsx" || lower === "jsx") {
    return (
      <svg
        width="13"
        height="13"
        viewBox="0 0 24 24"
        fill="none"
        aria-hidden
        className="shrink-0 text-sky-400"
      >
        <circle cx="12" cy="12" r="2.2" fill="currentColor" />
        <ellipse cx="12" cy="12" rx="9.5" ry="3.8" stroke="currentColor" strokeWidth="1.6" />
        <ellipse
          cx="12"
          cy="12"
          rx="9.5"
          ry="3.8"
          stroke="currentColor"
          strokeWidth="1.6"
          transform="rotate(60 12 12)"
        />
        <ellipse
          cx="12"
          cy="12"
          rx="9.5"
          ry="3.8"
          stroke="currentColor"
          strokeWidth="1.6"
          transform="rotate(120 12 12)"
        />
      </svg>
    );
  }
  if (lower === "ts" || lower === "mts" || lower === "cts") {
    return (
      <span
        aria-hidden
        className="inline-flex h-[13px] shrink-0 items-center justify-center rounded-[2px] bg-sky-500/20 px-0.5 text-[8px] font-bold leading-none text-sky-400"
      >
        TS
      </span>
    );
  }
  if (lower === "js" || lower === "mjs" || lower === "cjs") {
    return (
      <span
        aria-hidden
        className="inline-flex h-[13px] shrink-0 items-center justify-center rounded-[2px] bg-amber-500/20 px-0.5 text-[8px] font-bold leading-none text-amber-400"
      >
        JS
      </span>
    );
  }
  if (lower === "po" || lower === "pot") {
    return (
      <Languages aria-hidden size={13} strokeWidth={1.7} className="shrink-0 text-violet-400" />
    );
  }
  if (
    lower === "css" ||
    lower === "scss" ||
    lower === "less" ||
    lower === "html" ||
    lower === "json" ||
    lower === "yaml" ||
    lower === "yml"
  ) {
    return (
      <FileCode2 aria-hidden size={13} strokeWidth={1.7} className="shrink-0 text-indigo-400" />
    );
  }
  return (
    <FileText aria-hidden size={13} strokeWidth={1.7} className="shrink-0 text-muted-foreground" />
  );
}
