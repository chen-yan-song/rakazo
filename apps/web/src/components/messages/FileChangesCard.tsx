import { Trans } from "@lingui/react/macro";
import { ChevronDown, FileDiff } from "lucide-react";
import { useMemo, useState } from "react";
import type { FileChangeItem } from "../../lib/chat/file-changes";
import { splitFilePath, sumFileChanges } from "../../lib/chat/file-changes";
import { FileTypeBadge } from "./FileTypeIcon";

/**
 * 消息底部的「已更改 N 个文件 +X -Y」汇总卡片：
 * - 顶栏支持折叠/展开变更文件列表
 * - 右侧「审查」按钮与任意文件行均可打开右侧 Diff 审查面板并定位到对应文件
 */
export function FileChangesCard({
  files,
  messageId,
  onReview,
}: {
  files: readonly FileChangeItem[];
  messageId: string;
  onReview: (target: { messageId: string; focusPath?: string }) => void;
}) {
  const [open, setOpen] = useState(true);
  const totals = useMemo(() => sumFileChanges(files), [files]);

  if (files.length === 0) return null;

  return (
    <div
      data-testid="file-changes-card"
      className="mt-2 w-full overflow-hidden rounded-xl border border-border/70 bg-muted/25 text-body-sm"
    >
      <div className="flex items-center justify-between gap-2 px-3 py-2">
        <button
          type="button"
          aria-expanded={open}
          data-testid="file-changes-toggle"
          onClick={() => setOpen((value) => !value)}
          className="flex min-w-0 flex-1 cursor-pointer items-center gap-2 text-left outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
        >
          <span className="truncate font-medium text-foreground/90">
            <Trans>Changed {files.length} files</Trans>
          </span>
          <span className="inline-flex shrink-0 items-center gap-1.5 font-mono text-[12px] tabular-nums">
            <span className="text-emerald-400">+{totals.additions}</span>
            <span className="text-rose-400">-{totals.deletions}</span>
          </span>
          <ChevronDown
            aria-hidden
            size={14}
            strokeWidth={1.8}
            className={`shrink-0 text-muted-foreground transition-transform duration-150 ${
              open ? "rotate-0" : "-rotate-90"
            } motion-reduce:transition-none`}
          />
        </button>
        <button
          type="button"
          data-testid="file-changes-review-btn"
          onClick={() => onReview({ messageId })}
          className="inline-flex shrink-0 cursor-pointer items-center gap-1.5 rounded-lg border border-border/70 bg-background/60 px-2.5 py-1 text-[12px] font-medium text-foreground/90 outline-none transition-colors hover:bg-muted focus-visible:ring-2 focus-visible:ring-ring"
        >
          <FileDiff aria-hidden size={13} strokeWidth={1.7} />
          <span>
            <Trans>Review</Trans>
          </span>
        </button>
      </div>
      {open ? (
        <div
          data-testid="file-changes-list"
          className="divide-y divide-border/40 border-t border-border/60"
        >
          {files.map((file) => {
            const { fileName, dirPath, ext } = splitFilePath(file.path);
            return (
              <button
                key={file.path}
                type="button"
                data-testid="file-change-row"
                onClick={() => onReview({ messageId, focusPath: file.path })}
                className="flex w-full cursor-pointer items-center gap-2 px-3 py-2 text-left outline-none transition-colors hover:bg-muted/50 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
                title={file.path}
              >
                <FileTypeBadge ext={ext} />
                <span className="shrink-0 font-medium text-foreground/95">{fileName}</span>
                {dirPath ? (
                  <span className="min-w-0 flex-1 truncate text-[12px] text-muted-foreground/75">
                    {dirPath}
                  </span>
                ) : (
                  <span className="flex-1" />
                )}
                <span className="inline-flex shrink-0 items-center gap-1.5 font-mono text-[12px] tabular-nums">
                  <span className="text-emerald-400">+{file.additions}</span>
                  <span className="text-rose-400">-{file.deletions}</span>
                </span>
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
