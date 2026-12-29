import { Trans, useLingui } from "@lingui/react/macro";
import { Button } from "@rakazo/ui-web";
import {
  ChevronDown,
  FileDiff,
  GitBranch,
  GitCommitHorizontal,
  RefreshCw,
  Upload,
  X,
} from "lucide-react";
import type { PointerEvent as ReactPointerEvent } from "react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { FileTypeBadge } from "../../../components/messages/FileTypeIcon";
import type { FileChangeItem } from "../../../lib/chat/file-changes";
import { splitFilePath, sumFileChanges } from "../../../lib/chat/file-changes";
import { parseUnifiedDiff } from "../../../lib/pages/unified-diff";

type LocalGitRepoChanges = {
  name: string;
  path: string;
  branch: string;
  ahead?: number | null;
  files: FileChangeItem[];
};

type NumberedDiffRow = {
  kind: "context" | "added" | "removed" | "hunk";
  oldLine?: number;
  newLine?: number;
  text: string;
};

type SplitSide = {
  kind: "context" | "added" | "removed" | "empty";
  lineNo?: number;
  text: string;
};

type SplitDiffRow =
  | { kind: "hunk"; text: string }
  | { kind: "pair"; left: SplitSide; right: SplitSide };

const HUNK_START_RE = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/;
const SPLIT_RATIO_STORAGE_KEY = "rakazo:diff-split-ratio";
const DEFAULT_SPLIT_RATIO = 50;
const MIN_SPLIT_RATIO = 25;
const MAX_SPLIT_RATIO = 75;

function clampSplitRatio(value: number) {
  return Math.max(MIN_SPLIT_RATIO, Math.min(MAX_SPLIT_RATIO, value));
}

function readSplitRatio() {
  try {
    const saved = Number(localStorage.getItem(SPLIT_RATIO_STORAGE_KEY));
    if (Number.isFinite(saved) && saved >= MIN_SPLIT_RATIO && saved <= MAX_SPLIT_RATIO) {
      return saved;
    }
  } catch {
    /* 存储可能被禁用。 */
  }
  return DEFAULT_SPLIT_RATIO;
}

/** 为 unified diff 的每一行补上准确的旧/新行号。 */
function buildNumberedRows(diffText: string): NumberedDiffRow[] {
  const parsed = parseUnifiedDiff(diffText);
  if (!parsed || parsed.length === 0) {
    return diffText
      .replace(/\r\n/g, "\n")
      .split("\n")
      .map((text, idx) => ({ kind: "context", oldLine: idx + 1, newLine: idx + 1, text }));
  }
  const rows: NumberedDiffRow[] = [];
  for (const file of parsed) {
    let oldLine = 1;
    let newLine = 1;
    for (const line of file.lines) {
      if (line.kind === "hunk") {
        const match = HUNK_START_RE.exec(line.text);
        if (match?.[1] && match[2]) {
          oldLine = Number.parseInt(match[1], 10);
          newLine = Number.parseInt(match[2], 10);
          rows.push({ kind: "hunk", text: line.text });
        }
        continue;
      }
      if (line.kind === "context") {
        rows.push({ kind: "context", oldLine, newLine, text: line.text });
        oldLine += 1;
        newLine += 1;
      } else if (line.kind === "removed") {
        rows.push({ kind: "removed", oldLine, text: line.text });
        oldLine += 1;
      } else {
        rows.push({ kind: "added", newLine, text: line.text });
        newLine += 1;
      }
    }
  }
  return rows;
}

/**
 * 将连续的删除块与新增块逐行并排配对为左右分栏（Split Diff）行；
 * 多余的一侧用空白占位，确保旧/新文件变更直观左右对照。
 */
function buildSplitRows(numbered: readonly NumberedDiffRow[]): SplitDiffRow[] {
  const split: SplitDiffRow[] = [];
  let i = 0;
  while (i < numbered.length) {
    const row = numbered[i]!;
    if (row.kind === "hunk") {
      split.push({ kind: "hunk", text: row.text });
      i += 1;
      continue;
    }
    if (row.kind === "context") {
      split.push({
        kind: "pair",
        left: { kind: "context", lineNo: row.oldLine, text: row.text },
        right: { kind: "context", lineNo: row.newLine, text: row.text },
      });
      i += 1;
      continue;
    }
    const removed: NumberedDiffRow[] = [];
    const added: NumberedDiffRow[] = [];
    while (i < numbered.length && numbered[i]!.kind === "removed") {
      removed.push(numbered[i]!);
      i += 1;
    }
    while (i < numbered.length && numbered[i]!.kind === "added") {
      added.push(numbered[i]!);
      i += 1;
    }
    const maxLen = Math.max(removed.length, added.length);
    for (let j = 0; j < maxLen; j += 1) {
      const rem = removed[j];
      const add = added[j];
      split.push({
        kind: "pair",
        left: rem
          ? { kind: "removed", lineNo: rem.oldLine, text: rem.text }
          : { kind: "empty", text: "" },
        right: add
          ? { kind: "added", lineNo: add.newLine, text: add.text }
          : { kind: "empty", text: "" },
      });
    }
  }
  return split;
}

function SplitCell({ side, divider }: { side: SplitSide; divider?: boolean }) {
  const isAdded = side.kind === "added";
  const isRemoved = side.kind === "removed";
  const isEmpty = side.kind === "empty";
  const bg = isAdded
    ? "bg-emerald-500/15"
    : isRemoved
      ? "bg-rose-500/15"
      : isEmpty
        ? "bg-muted/20"
        : "";
  const gutterBorder = isAdded
    ? "border-s-2 border-s-emerald-400 text-emerald-300/80"
    : isRemoved
      ? "border-s-2 border-s-rose-400 text-rose-300/80"
      : "text-muted-foreground/50";
  const textColor = isAdded
    ? "text-emerald-200"
    : isRemoved
      ? "text-rose-200"
      : "text-foreground/85";

  return (
    <>
      <td
        className={`w-9 select-none border-e border-border/30 px-1.5 text-right tabular-nums ${bg} ${gutterBorder}`}
      >
        {side.lineNo ?? ""}
      </td>
      <td
        className={`overflow-hidden whitespace-pre px-2 align-top ${bg} ${
          divider ? "border-e border-border/60" : ""
        }`}
      >
        <div
          className={`overflow-x-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden ${textColor}`}
        >
          {isEmpty ? " " : side.text || " "}
        </div>
      </td>
    </>
  );
}

function DiffFileSection({
  file,
  layout,
  splitRatio,
  onSplitRatioChange,
  focused,
  defaultOpen,
}: {
  file: FileChangeItem;
  layout: "split" | "unified";
  splitRatio: number;
  onSplitRatioChange: (next: number) => void;
  focused: boolean;
  defaultOpen: boolean;
}) {
  const { t } = useLingui();
  const [open, setOpen] = useState(defaultOpen);
  const sectionRef = useRef<HTMLDivElement>(null);
  const tableWrapRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ x: number; ratio: number; width: number } | null>(null);
  const { fileName, dirPath, ext } = useMemo(() => splitFilePath(file.path), [file.path]);
  const rows = useMemo(() => buildNumberedRows(file.diff), [file.diff]);
  const splitRows = useMemo(() => buildSplitRows(rows), [rows]);

  useEffect(() => {
    if (!focused) return;
    setOpen(true);
    sectionRef.current?.scrollIntoView({ block: "start", behavior: "smooth" });
  }, [focused]);

  const stopDrag = (event: ReactPointerEvent<HTMLDivElement>) => {
    dragRef.current = null;
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  };

  return (
    <div
      ref={sectionRef}
      data-testid="diff-review-file"
      data-layout={layout}
      data-focused={focused || undefined}
      className={`overflow-hidden rounded-xl border bg-background/60 ${
        focused ? "border-sky-500/60" : "border-border/70"
      }`}
    >
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((value) => !value)}
        className="flex w-full cursor-pointer items-center gap-2 border-b border-border/50 bg-muted/40 px-3 py-2 text-left text-body-sm outline-none transition-colors hover:bg-muted/70 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
        title={file.path}
      >
        <FileTypeBadge ext={ext} />
        <span className="shrink-0 font-medium text-foreground">{fileName}</span>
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
        <ChevronDown
          aria-hidden
          size={14}
          strokeWidth={1.8}
          className={`shrink-0 text-muted-foreground transition-transform duration-150 ${
            open ? "rotate-0" : "-rotate-90"
          } motion-reduce:transition-none`}
        />
      </button>
      {open ? (
        <div
          ref={tableWrapRef}
          className="relative overflow-x-auto bg-background/90 font-mono text-[12px] leading-5"
        >
          {layout === "split" ? (
            <>
              <div
                role="separator"
                tabIndex={0}
                data-testid="diff-split-divider"
                aria-label={t`Resize diff columns`}
                aria-orientation="vertical"
                aria-valuemin={MIN_SPLIT_RATIO}
                aria-valuemax={MAX_SPLIT_RATIO}
                aria-valuenow={Math.round(splitRatio)}
                title={t`Drag to resize columns; double-click to reset`}
                style={{ left: `${splitRatio}%` }}
                className="absolute inset-y-0 z-10 -ms-1 w-2 cursor-col-resize touch-none bg-transparent transition-colors hover:bg-sky-400/40 focus-visible:bg-sky-400/50 focus-visible:outline-none"
                onPointerDown={(event) => {
                  if (event.button !== 0) return;
                  event.preventDefault();
                  const width = tableWrapRef.current?.getBoundingClientRect().width ?? 0;
                  if (width <= 0) return;
                  event.currentTarget.setPointerCapture(event.pointerId);
                  dragRef.current = { x: event.clientX, ratio: splitRatio, width };
                }}
                onPointerMove={(event) => {
                  const active = dragRef.current;
                  if (!active) return;
                  const deltaPercent = ((event.clientX - active.x) / active.width) * 100;
                  onSplitRatioChange(clampSplitRatio(active.ratio + deltaPercent));
                }}
                onPointerUp={stopDrag}
                onPointerCancel={stopDrag}
                onDoubleClick={() => onSplitRatioChange(DEFAULT_SPLIT_RATIO)}
                onKeyDown={(event) => {
                  if (event.key === "ArrowLeft") {
                    event.preventDefault();
                    onSplitRatioChange(clampSplitRatio(splitRatio - 4));
                  } else if (event.key === "ArrowRight") {
                    event.preventDefault();
                    onSplitRatioChange(clampSplitRatio(splitRatio + 4));
                  } else if (event.key === "Home") {
                    event.preventDefault();
                    onSplitRatioChange(DEFAULT_SPLIT_RATIO);
                  }
                }}
              />
              <table
                className="w-full min-w-[520px] table-fixed border-collapse"
                data-testid="diff-split-table"
              >
                <colgroup>
                  <col style={{ width: "36px" }} />
                  <col style={{ width: `calc(${splitRatio}% - 36px)` }} />
                  <col style={{ width: "36px" }} />
                  <col style={{ width: `calc(${100 - splitRatio}% - 36px)` }} />
                </colgroup>
                <tbody>
                  {splitRows.map((row, index) => {
                    if (row.kind === "hunk") {
                      return (
                        <tr key={index} className="bg-muted/35 text-muted-foreground/70">
                          <td
                            colSpan={4}
                            className="select-none border-y border-border/40 px-3 py-1 text-[11px]"
                          >
                            {row.text}
                          </td>
                        </tr>
                      );
                    }
                    return (
                      <tr key={index} data-testid="diff-split-row" className="hover:bg-muted/15">
                        <SplitCell side={row.left} divider />
                        <SplitCell side={row.right} />
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </>
          ) : (
            <table className="w-full border-collapse" data-testid="diff-unified-table">
              <tbody>
                {rows.map((row, index) => {
                  if (row.kind === "hunk") {
                    return (
                      <tr key={index} className="bg-muted/35 text-muted-foreground/70">
                        <td
                          colSpan={2}
                          className="select-none border-y border-border/40 px-3 py-1 text-[11px]"
                        >
                          {row.text}
                        </td>
                      </tr>
                    );
                  }
                  const isAdded = row.kind === "added";
                  const isRemoved = row.kind === "removed";
                  const lineNo = isRemoved ? row.oldLine : row.newLine;
                  return (
                    <tr
                      key={index}
                      className={
                        isAdded
                          ? "bg-emerald-500/15"
                          : isRemoved
                            ? "bg-rose-500/15"
                            : "hover:bg-muted/20"
                      }
                    >
                      <td
                        className={`w-10 shrink-0 select-none border-e border-border/30 px-2 text-right tabular-nums ${
                          isAdded
                            ? "border-s-2 border-s-emerald-400 text-emerald-300/80"
                            : isRemoved
                              ? "border-s-2 border-s-rose-400 text-rose-300/80"
                              : "text-muted-foreground/50"
                        }`}
                      >
                        {lineNo ?? ""}
                      </td>
                      <td className="whitespace-pre px-3 text-foreground/90">
                        <span
                          className={
                            isAdded
                              ? "text-emerald-200"
                              : isRemoved
                                ? "text-rose-200"
                                : "text-foreground/85"
                          }
                        >
                          {row.text || " "}
                        </span>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>
      ) : null}
    </div>
  );
}

/**
 * 右侧代码「审查」面板：
 * - 支持「按轮次」「全部」「本地仓库」三种数据源切换（无轮次变更时自动加载本机 Git 仓库实时改动）
 * - 默认左右分栏（Split Diff），支持拖拽中间分割线调整比例（双击重置 50/50 并记住偏好）
 * - 支持切换「分栏 / 统一」、刷新本地 Diff、逐文件折叠与跳转定位
 */
export function ChangesReviewPanel({
  turns,
  activeMessageId,
  focusPath,
  projects = [],
  onClose,
}: {
  turns: readonly { messageId: string; createdAt: string; files: FileChangeItem[] }[];
  activeMessageId?: string;
  focusPath?: string;
  /** 当前 Bot / 任务明确涉及的本地项目列表，严格仅扫描这些仓库。 */
  projects?: readonly string[];
  onClose: () => void;
}) {
  const { t } = useLingui();
  const initialScope = activeMessageId
    ? "turn"
    : turns.length > 0
      ? "all"
      : "local";
  const [scope, setScope] = useState<"turn" | "all" | "local">(initialScope);
  const [layout, setLayout] = useState<"split" | "unified">("split");
  const [splitRatio, setSplitRatio] = useState<number>(readSplitRatio);
  const [localRepos, setLocalRepos] = useState<LocalGitRepoChanges[]>([]);
  const [selectedRepoPath, setSelectedRepoPath] = useState<string>("");
  const [localLoading, setLocalLoading] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [commitTargetPath, setCommitTargetPath] = useState<string | null>(null);
  const [commitMessage, setCommitMessage] = useState("");
  const [committingPath, setCommittingPath] = useState<string | null>(null);
  const [pushingPath, setPushingPath] = useState<string | null>(null);
  const [commitNotice, setCommitNotice] = useState<{ tone: "ok" | "error"; text: string } | null>(
    null,
  );
  const projectsKey = useMemo(() => projects.join("\0"), [projects]);

  const loadLocalRepos = useCallback(async () => {
    const projectList = projectsKey ? projectsKey.split("\0") : [];
    if (projectList.length === 0) {
      setLocalRepos([]);
      setSelectedRepoPath("");
      return;
    }
    setLocalLoading(true);
    setLocalError(null);
    try {
      const response = await fetch("/api/local-git-diff", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ projects: projectList }),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const data = (await response.json()) as { repos?: LocalGitRepoChanges[] };
      const repos = Array.isArray(data.repos) ? data.repos : [];
      setLocalRepos(repos);
      setSelectedRepoPath((current) =>
        current && repos.some((repo) => repo.path === current)
          ? current
          : (repos.find((repo) => repo.files.length > 0)?.path ?? repos[0]?.path ?? ""),
      );
    } catch {
      setLocalError(t`Failed to load local git changes.`);
    } finally {
      setLocalLoading(false);
    }
  }, [projectsKey, t]);

  useEffect(() => {
    try {
      localStorage.setItem(SPLIT_RATIO_STORAGE_KEY, String(Math.round(splitRatio * 10) / 10));
    } catch {
      /* 存储可能被禁用。 */
    }
  }, [splitRatio]);

  useEffect(() => {
    if (activeMessageId) setScope("turn");
    else if (turns.length === 0) setScope("local");
  }, [activeMessageId, turns.length]);

  // 只要对话涉及本地项目，打开面板即实时拉取各项目分支与改动（无论当前处于按轮次/全部/本地仓库）。
  useEffect(() => {
    if (!projectsKey) {
      setLocalRepos([]);
      setSelectedRepoPath("");
      return;
    }
    void loadLocalRepos();
  }, [loadLocalRepos, projectsKey]);

  const activeLocalRepo = useMemo(
    () => localRepos.find((repo) => repo.path === selectedRepoPath) ?? localRepos[0],
    [localRepos, selectedRepoPath],
  );

  const commitTargetRepo = useMemo(
    () =>
      commitTargetPath ? localRepos.find((repo) => repo.path === commitTargetPath) : undefined,
    [commitTargetPath, localRepos],
  );

  const files = useMemo(() => {
    if (scope === "local") return activeLocalRepo?.files ?? [];
    if (scope === "turn" && activeMessageId) {
      return turns.find((turn) => turn.messageId === activeMessageId)?.files ?? [];
    }
    const merged = new Map<string, FileChangeItem>();
    for (const turn of turns) {
      for (const file of turn.files) merged.set(file.path, file);
    }
    return [...merged.values()];
  }, [activeLocalRepo, activeMessageId, scope, turns]);

  const totals = useMemo(() => sumFileChanges(files), [files]);

  function buildDefaultCommitMessage(targetFiles: readonly FileChangeItem[]): string {
    const first = targetFiles[0] ? splitFilePath(targetFiles[0].path).fileName : "";
    if (!first) return "chore: 提交本地修改";
    if (targetFiles.length === 1) return `chore: 更新 ${first}`;
    return `chore: 更新 ${first} 等 ${targetFiles.length} 个文件`;
  }

  function openCommitBar(repo: LocalGitRepoChanges) {
    if (repo.files.length === 0) return;
    setCommitNotice(null);
    setSelectedRepoPath(repo.path);
    setCommitMessage(buildDefaultCommitMessage(repo.files));
    setCommitTargetPath(repo.path);
  }

  async function submitCommit(repo: LocalGitRepoChanges, pushAfter: boolean) {
    if (!commitMessage.trim()) return;
    setCommittingPath(repo.path);
    setCommitNotice(null);
    try {
      const response = await fetch("/api/local-git-commit", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          repoPath: repo.path,
          message: commitMessage.trim(),
          files: repo.files.map((file) => file.path),
          push: pushAfter,
        }),
      });
      const data = (await response.json().catch(() => ({}))) as {
        ok?: boolean;
        hash?: string;
        message?: string;
        pushed?: boolean;
        pushError?: string;
        error?: string;
      };
      if (!response.ok || !data.ok) {
        setCommitNotice({
          tone: "error",
          text: `${repo.name}：${data.error || `提交失败（HTTP ${response.status}）`}`,
        });
        return;
      }
      setCommitTargetPath(null);
      setCommitMessage("");
      if (data.pushError) {
        setCommitNotice({
          tone: "error",
          text: `${repo.name} 已提交 ${data.hash ?? ""}，但推送失败：${data.pushError}`,
        });
      } else if (data.pushed) {
        setCommitNotice({
          tone: "ok",
          text: `${repo.name}（${repo.branch}）已提交并推送 ${data.hash ?? ""}：${data.message ?? ""}`.trim(),
        });
      } else {
        setCommitNotice({
          tone: "ok",
          text: `${repo.name}（${repo.branch}）已提交 ${data.hash ?? ""}：${data.message ?? ""}`.trim(),
        });
      }
      await loadLocalRepos();
    } catch (error) {
      setCommitNotice({
        tone: "error",
        text: `${repo.name}：${error instanceof Error ? error.message : "提交失败"}`,
      });
    } finally {
      setCommittingPath(null);
    }
  }

  async function pushRepo(repo: LocalGitRepoChanges) {
    setPushingPath(repo.path);
    setCommitNotice(null);
    try {
      const response = await fetch("/api/local-git-push", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ repoPath: repo.path }),
      });
      const data = (await response.json().catch(() => ({}))) as {
        ok?: boolean;
        output?: string;
        error?: string;
      };
      if (!response.ok || !data.ok) {
        setCommitNotice({
          tone: "error",
          text: `${repo.name}：${data.error || `推送失败（HTTP ${response.status}）`}`,
        });
        return;
      }
      setCommitNotice({
        tone: "ok",
        text: `已推送 ${repo.name}（${repo.branch}）到远端`,
      });
      await loadLocalRepos();
    } catch (error) {
      setCommitNotice({
        tone: "error",
        text: `${repo.name}：${error instanceof Error ? error.message : "推送失败"}`,
      });
    } finally {
      setPushingPath(null);
    }
  }

  return (
    <div data-testid="changes-review-panel" className="flex h-full min-h-0 flex-col gap-3 py-3">
      <div className="sticky top-0 z-10 -mx-5 flex flex-wrap items-center gap-2 border-b border-border/60 bg-background/95 px-5 pb-3 pt-1 backdrop-blur">
        <FileDiff aria-hidden size={15} strokeWidth={1.8} className="shrink-0 text-foreground/85" />
        <span className="font-medium text-foreground">
          <Trans>Review</Trans>
        </span>
        <div className="inline-flex rounded-lg border border-border/60 bg-muted/40 p-0.5 text-[11px]">
          {activeMessageId ? (
            <button
              type="button"
              onClick={() => setScope("turn")}
              className={`cursor-pointer rounded-md px-2 py-0.5 transition-colors ${
                scope === "turn"
                  ? "bg-background font-medium text-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <Trans>By turn</Trans>
            </button>
          ) : null}
          {turns.length > 0 ? (
            <button
              type="button"
              onClick={() => setScope("all")}
              className={`cursor-pointer rounded-md px-2 py-0.5 transition-colors ${
                scope === "all"
                  ? "bg-background font-medium text-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <Trans>All</Trans>
            </button>
          ) : null}
          {projects.length > 0 ? (
            <button
              type="button"
              data-testid="diff-scope-local"
              onClick={() => setScope("local")}
              className={`cursor-pointer rounded-md px-2 py-0.5 transition-colors ${
                scope === "local"
                  ? "bg-background font-medium text-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <Trans>Local repos</Trans>
            </button>
          ) : null}
        </div>
        <div
          className="inline-flex rounded-lg border border-border/60 bg-muted/40 p-0.5 text-[11px]"
          role="group"
        >
          <button
            type="button"
            data-testid="diff-layout-split"
            aria-pressed={layout === "split"}
            onClick={() => setLayout("split")}
            className={`cursor-pointer rounded-md px-2 py-0.5 transition-colors ${
              layout === "split"
                ? "bg-background font-medium text-foreground shadow-sm"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <Trans>Split</Trans>
          </button>
          <button
            type="button"
            data-testid="diff-layout-unified"
            aria-pressed={layout === "unified"}
            onClick={() => setLayout("unified")}
            className={`cursor-pointer rounded-md px-2 py-0.5 transition-colors ${
              layout === "unified"
                ? "bg-background font-medium text-foreground shadow-sm"
                : "text-muted-foreground hover:text-foreground"
            }`}
          >
            <Trans>Unified</Trans>
          </button>
        </div>
        {projects.length > 0 ? (
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={t`Refresh`}
            disabled={localLoading}
            onClick={() => void loadLocalRepos()}
          >
            <RefreshCw className={`size-3.5 ${localLoading ? "animate-spin" : ""}`} />
          </Button>
        ) : null}
        <span className="ms-auto inline-flex shrink-0 items-center gap-1.5 font-mono text-[12px] tabular-nums">
          <span className="text-emerald-400">+{totals.additions}</span>
          <span className="text-rose-400">-{totals.deletions}</span>
        </span>
        <Button
          variant="floating"
          size="icon-lg"
          aria-label={t`Close panel`}
          onClick={onClose}
        >
          <X className="size-4.5" strokeWidth={1.75} />
        </Button>
      </div>

      {/* 项目与分支状态栏：在按轮次 / 全部 / 本地仓库所有视图下始终展示，每个项目均带独立提交/推送按钮 */}
      {localRepos.length > 0 ? (
        <div data-testid="diff-projects-bar" className="flex flex-col gap-1.5">
          {localRepos.map((repo) => {
            const selected = scope === "local" && repo.path === activeLocalRepo?.path;
            const repoTotals = sumFileChanges(repo.files);
            const hasChanges = repo.files.length > 0;
            const aheadCount = repo.ahead ?? 0;
            const showPush = aheadCount > 0 || repo.ahead === null;
            const isCommitting = committingPath === repo.path;
            const isPushing = pushingPath === repo.path;
            return (
              <div
                key={repo.path}
                data-testid="diff-project-row"
                data-repo-name={repo.name}
                className={`flex flex-wrap items-center gap-2 rounded-xl border px-3 py-2 text-[12px] transition-colors ${
                  selected
                    ? "border-sky-500/50 bg-sky-500/10"
                    : "border-border/60 bg-muted/25 hover:bg-muted/40"
                }`}
              >
                <button
                  type="button"
                  onClick={() => {
                    setSelectedRepoPath(repo.path);
                    setScope("local");
                  }}
                  title={repo.path}
                  className="flex min-w-0 flex-1 cursor-pointer flex-wrap items-center gap-2 text-left outline-none"
                >
                  <span className="font-medium text-foreground">{repo.name}</span>
                  <span className="inline-flex items-center gap-1 rounded-md border border-border/60 bg-background/70 px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground">
                    <GitBranch className="size-3 shrink-0" />
                    <span>{repo.branch}</span>
                  </span>
                  {hasChanges ? (
                    <span className="inline-flex items-center gap-1.5 font-mono text-[11px] tabular-nums">
                      <span className="text-emerald-400">+{repoTotals.additions}</span>
                      <span className="text-rose-400">-{repoTotals.deletions}</span>
                      <span className="text-muted-foreground">（{repo.files.length} 个文件）</span>
                    </span>
                  ) : (
                    <span className="text-[11px] text-muted-foreground/80">工作区干净</span>
                  )}
                  {aheadCount > 0 ? (
                    <span className="rounded-md bg-amber-500/15 px-1.5 py-0.5 text-[11px] text-amber-300">
                      待推送 {aheadCount}
                    </span>
                  ) : null}
                </button>
                <div className="ms-auto flex shrink-0 items-center gap-1.5">
                  {hasChanges ? (
                    <Button
                      variant="outline"
                      size="sm"
                      data-testid="diff-project-commit-btn"
                      disabled={isCommitting || isPushing}
                      onClick={() => openCommitBar(repo)}
                      className="h-7 gap-1 px-2.5 text-[12px] font-medium"
                    >
                      <GitCommitHorizontal className="size-3.5" />
                      <span>
                        <Trans>Commit</Trans>
                      </span>
                    </Button>
                  ) : null}
                  {showPush ? (
                    <Button
                      variant="outline"
                      size="sm"
                      data-testid="diff-project-push-btn"
                      disabled={isCommitting || isPushing}
                      onClick={() => void pushRepo(repo)}
                      className="h-7 gap-1 px-2.5 text-[12px] font-medium"
                    >
                      <Upload className="size-3.5" />
                      <span>
                        {isPushing ? "推送中…" : aheadCount > 0 ? `推送 ${aheadCount}` : "推送"}
                      </span>
                    </Button>
                  ) : null}
                </div>
              </div>
            );
          })}
        </div>
      ) : null}

      {commitTargetRepo ? (
        <div
          data-testid="diff-commit-bar"
          className="flex flex-col gap-2 rounded-xl border border-border/70 bg-muted/35 p-2.5"
        >
          <div className="flex items-center gap-1.5 text-[11px] text-muted-foreground">
            <span>
              提交仓库：<strong className="text-foreground">{commitTargetRepo.name}</strong>（
              {commitTargetRepo.branch}）· 仅暂存当前列出的 {commitTargetRepo.files.length} 个文件
            </span>
          </div>
          <div className="flex items-center gap-2">
            <input
              type="text"
              data-testid="diff-commit-input"
              value={commitMessage}
              onChange={(event) => setCommitMessage(event.target.value)}
              onKeyDown={(event) => {
                const isBusy = committingPath === commitTargetRepo.path;
                if ((event.metaKey || event.ctrlKey) && event.key === "Enter") {
                  event.preventDefault();
                  if (!isBusy && commitMessage.trim()) void submitCommit(commitTargetRepo, true);
                } else if (event.key === "Escape") {
                  event.preventDefault();
                  event.stopPropagation();
                  setCommitTargetPath(null);
                }
              }}
              placeholder="输入简体中文提交说明（如 feat: 优化展示逻辑）"
              className="h-8 min-w-0 flex-1 rounded-lg border border-border/70 bg-background px-2.5 text-[12px] text-foreground outline-none focus:border-sky-500/70"
            />
            <Button
              variant="ghost"
              size="sm"
              className="h-8 px-2.5 text-[12px]"
              disabled={committingPath === commitTargetRepo.path}
              onClick={() => setCommitTargetPath(null)}
            >
              取消
            </Button>
            <Button
              variant="outline"
              size="sm"
              data-testid="diff-commit-submit-btn"
              className="h-8 px-2.5 text-[12px]"
              disabled={committingPath === commitTargetRepo.path || !commitMessage.trim()}
              onClick={() => void submitCommit(commitTargetRepo, false)}
            >
              {committingPath === commitTargetRepo.path ? "提交中…" : "仅提交"}
            </Button>
            <Button
              variant="default"
              size="sm"
              data-testid="diff-commit-push-btn"
              className="h-8 px-3 text-[12px]"
              disabled={committingPath === commitTargetRepo.path || !commitMessage.trim()}
              onClick={() => void submitCommit(commitTargetRepo, true)}
            >
              {committingPath === commitTargetRepo.path ? "处理中…" : "提交并推送"}
            </Button>
          </div>
        </div>
      ) : null}

      {commitNotice ? (
        <div
          data-testid="diff-commit-notice"
          className={`rounded-lg border px-3 py-2 text-[12px] ${
            commitNotice.tone === "ok"
              ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-300"
              : "border-rose-500/40 bg-rose-500/10 text-rose-300"
          }`}
        >
          {commitNotice.text}
        </div>
      ) : null}

      {scope === "local" && localLoading && localRepos.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border/70 p-6 text-center text-body-sm text-muted-foreground">
          <Trans>Scanning local repositories…</Trans>
        </div>
      ) : scope === "local" && localError ? (
        <div className="rounded-xl border border-dashed border-rose-500/40 p-6 text-center text-body-sm text-rose-300">
          {localError}
        </div>
      ) : files.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border/70 p-6 text-center text-body-sm text-muted-foreground">
          <Trans>No file changes to review yet.</Trans>
        </div>
      ) : (
        <div className="space-y-3 pb-4">
          {files.map((file) => (
            <DiffFileSection
              key={`${scope}:${activeLocalRepo?.path ?? activeMessageId ?? "all"}:${file.path}`}
              file={file}
              layout={layout}
              splitRatio={splitRatio}
              onSplitRatioChange={setSplitRatio}
              focused={focusPath === file.path}
              defaultOpen={!focusPath || focusPath === file.path}
            />
          ))}
        </div>
      )}
    </div>
  );
}
