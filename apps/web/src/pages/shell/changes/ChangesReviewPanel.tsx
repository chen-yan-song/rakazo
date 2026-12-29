import { Trans, useLingui } from "@lingui/react/macro";
import { Button } from "@rakazo/ui-web";
import { ChevronDown, FileDiff, GitBranch, RefreshCw, Upload, X } from "lucide-react";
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
  upstream?: string | null;
  ahead?: number | null;
  remoteBranches?: string[];
  files: FileChangeItem[];
};

type PendingUpstreamPush = {
  repoPath: string;
  repoName: string;
  branch: string;
  hash?: string;
  remoteBranches: string[];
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
 * - 支持「按轮次」「全部」「本地仓库」三种视图
 * - 无指定轮次且检测到本地改动时，默认进入「本地仓库」并按项目分组展示（头行紧贴各自文件）
 * - 每个项目自带独立「提交并推送」按钮，就地展开提交说明输入框并直接 commit + push（自动忽略 lockfile）
 * - 默认左右分栏（Split Diff），支持拖拽中间分割线调整比例（双击重置 50/50 并记住偏好）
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
    : projects.length > 0
      ? "local"
      : "all";
  const [scope, setScope] = useState<"turn" | "all" | "local">(initialScope);
  const [layout, setLayout] = useState<"split" | "unified">("split");
  const [splitRatio, setSplitRatio] = useState<number>(readSplitRatio);
  const [localRepos, setLocalRepos] = useState<LocalGitRepoChanges[]>([]);
  const [localLoading, setLocalLoading] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [collapsedRepos, setCollapsedRepos] = useState<Record<string, boolean>>({});
  const [commitTargetPath, setCommitTargetPath] = useState<string | null>(null);
  const [commitMessage, setCommitMessage] = useState("");
  const [targetBranch, setTargetBranch] = useState("");
  const [customBranchMode, setCustomBranchMode] = useState(false);
  const [committingPath, setCommittingPath] = useState<string | null>(null);
  const [pendingUpstream, setPendingUpstream] = useState<PendingUpstreamPush | null>(null);
  const [pendingTargetBranch, setPendingTargetBranch] = useState("");
  const [pendingCustomMode, setPendingCustomMode] = useState(false);
  const [bindingPush, setBindingPush] = useState(false);
  const [commitNotice, setCommitNotice] = useState<{ tone: "ok" | "error"; text: string } | null>(
    null,
  );
  const projectsKey = useMemo(() => projects.join("\0"), [projects]);
  const turnsKey = useMemo(
    () =>
      turns
        .map((turn) => `${turn.messageId}:${turn.files.map((file) => `${file.path}+${file.additions}-${file.deletions}`).join(",")}`)
        .join("|"),
    [turns],
  );
  const requestSeqRef = useRef(0);

  const loadLocalRepos = useCallback(async () => {
    const projectList = projectsKey ? projectsKey.split("\0") : [];
    if (projectList.length === 0) {
      setLocalRepos([]);
      return;
    }
    const seq = ++requestSeqRef.current;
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
      if (seq !== requestSeqRef.current) return;
      const repos = (Array.isArray(data.repos) ? data.repos : []).filter(
        (repo) => repo.files.length > 0,
      );
      setLocalRepos(repos);
    } catch {
      if (seq !== requestSeqRef.current) return;
      setLocalError(t`Failed to load local git changes.`);
    } finally {
      if (seq === requestSeqRef.current) setLocalLoading(false);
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
    else if (projectsKey) setScope("local");
    else setScope("all");
  }, [activeMessageId, projectsKey]);

  // 只要对话涉及本地项目：打开面板、Bot 产出新改动时均实时拉取（不再静默回退到历史快照，避免展示旧 diff）。
  useEffect(() => {
    if (!projectsKey) {
      setLocalRepos([]);
      return;
    }
    void loadLocalRepos();
  }, [loadLocalRepos, projectsKey, turnsKey]);

  // 切回浏览器窗口或标签页时自动刷新本机实时 diff。
  useEffect(() => {
    if (!projectsKey) return;
    const onFocus = () => void loadLocalRepos();
    const onVisibility = () => {
      if (document.visibilityState === "visible") void loadLocalRepos();
    };
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [loadLocalRepos, projectsKey]);

  const changedRepos = useMemo(
    () => localRepos.filter((repo) => repo.files.length > 0),
    [localRepos],
  );

  const historyFiles = useMemo(() => {
    if (scope === "turn" && activeMessageId) {
      return turns.find((turn) => turn.messageId === activeMessageId)?.files ?? [];
    }
    const merged = new Map<string, FileChangeItem>();
    for (const turn of turns) {
      for (const file of turn.files) merged.set(file.path, file);
    }
    return [...merged.values()];
  }, [activeMessageId, scope, turns]);

  const totals = useMemo(() => {
    if (scope === "local") {
      return changedRepos.reduce(
        (acc, repo) => {
          const t = sumFileChanges(repo.files);
          return { additions: acc.additions + t.additions, deletions: acc.deletions + t.deletions };
        },
        { additions: 0, deletions: 0 },
      );
    }
    return sumFileChanges(historyFiles);
  }, [changedRepos, historyFiles, scope]);

  function buildDefaultCommitMessage(targetFiles: readonly FileChangeItem[]): string {
    const first = targetFiles[0] ? splitFilePath(targetFiles[0].path).fileName : "";
    if (!first) return "chore: 提交并推送本地修改";
    if (targetFiles.length === 1) return `chore: 更新 ${first}`;
    return `chore: 更新 ${first} 等 ${targetFiles.length} 个文件`;
  }

  function openCommitBar(repo: LocalGitRepoChanges) {
    if (repo.files.length === 0) return;
    setCommitNotice(null);
    setPendingUpstream(null);
    setCollapsedRepos((prev) => ({ ...prev, [repo.path]: false }));
    if (commitTargetPath === repo.path) {
      setCommitTargetPath(null);
      return;
    }
    setCommitMessage(buildDefaultCommitMessage(repo.files));
    const candidates = repo.remoteBranches ?? [];
    setTargetBranch(candidates[0] ?? repo.branch);
    setCustomBranchMode(candidates.length === 0);
    setCommitTargetPath(repo.path);
  }

  async function submitCommitAndPush(repo: LocalGitRepoChanges) {
    const msg = commitMessage.trim();
    if (!msg) return;
    const needsPickUpstream = repo.upstream === null;
    const chosenTarget = needsPickUpstream ? targetBranch.trim() : "";
    if (needsPickUpstream && !chosenTarget) {
      setCommitNotice({ tone: "error", text: "请选择或输入目标远端分支名后再推送。" });
      return;
    }
    setCommittingPath(repo.path);
    setCommitNotice(null);
    setPendingUpstream(null);
    try {
      const response = await fetch("/api/local-git-commit", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          repoPath: repo.path,
          message: msg,
          files: repo.files.map((file) => file.path),
          push: true,
          ...(chosenTarget ? { targetBranch: chosenTarget } : {}),
        }),
      });
      const data = (await response.json().catch(() => ({}))) as {
        ok?: boolean;
        hash?: string;
        message?: string;
        pushed?: boolean;
        upstream?: string;
        pushError?: string;
        needsUpstream?: boolean;
        branch?: string;
        remoteBranches?: string[];
        error?: string;
      };
      if (!response.ok || !data.ok) {
        setCommitNotice({
          tone: "error",
          text: `${repo.name}（${repo.branch}）：${data.error || `提交失败（HTTP ${response.status}）`}`,
        });
        return;
      }
      setCommitTargetPath(null);
      setCommitMessage("");
      if (data.needsUpstream) {
        const candidates = data.remoteBranches ?? [];
        setPendingUpstream({
          repoPath: repo.path,
          repoName: repo.name,
          branch: data.branch ?? repo.branch,
          hash: data.hash,
          remoteBranches: candidates,
        });
        setPendingTargetBranch(candidates[0] ?? data.branch ?? repo.branch);
        setPendingCustomMode(candidates.length === 0);
        setCommitNotice({
          tone: "error",
          text: `${repo.name}（${repo.branch}）已提交 ${data.hash ?? ""}，但当前分支未绑定远端上游，请在下方选择目标远端分支后点击「推送并绑定」。`,
        });
      } else if (data.pushError) {
        setCommitNotice({
          tone: "error",
          text: `${repo.name}（${repo.branch}）已提交 ${data.hash ?? ""}，但推送失败：${data.pushError}`,
        });
      } else {
        const targetLabel = data.upstream ? ` → ${data.upstream}` : "";
        setCommitNotice({
          tone: "ok",
          text: `${repo.name}（${repo.branch}${targetLabel}）已提交并推送 ${data.hash ?? ""}：${data.message ?? ""}`.trim(),
        });
      }
      await loadLocalRepos();
    } catch (error) {
      setCommitNotice({
        tone: "error",
        text: `${repo.name}（${repo.branch}）：${error instanceof Error ? error.message : "提交并推送失败"}`,
      });
    } finally {
      setCommittingPath(null);
    }
  }

  async function submitPendingUpstreamPush() {
    if (!pendingUpstream) return;
    const chosen = pendingTargetBranch.trim();
    if (!chosen) return;
    setBindingPush(true);
    try {
      const response = await fetch("/api/local-git-push", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          repoPath: pendingUpstream.repoPath,
          targetBranch: chosen,
        }),
      });
      const data = (await response.json().catch(() => ({}))) as {
        ok?: boolean;
        upstream?: string;
        error?: string;
      };
      if (!response.ok || !data.ok) {
        setCommitNotice({
          tone: "error",
          text: `${pendingUpstream.repoName}（${pendingUpstream.branch}）推送失败：${data.error || `HTTP ${response.status}`}`,
        });
        return;
      }
      const label = data.upstream ?? `origin/${chosen}`;
      setCommitNotice({
        tone: "ok",
        text: `${pendingUpstream.repoName}（${pendingUpstream.branch} → ${label}）已推送并建立跟踪${pendingUpstream.hash ? `（${pendingUpstream.hash}）` : ""}`,
      });
      setPendingUpstream(null);
      await loadLocalRepos();
    } catch (error) {
      setCommitNotice({
        tone: "error",
        text: `${pendingUpstream.repoName}：${error instanceof Error ? error.message : "推送失败"}`,
      });
    } finally {
      setBindingPush(false);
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
              onClick={() => {
                setScope("local");
                void loadLocalRepos();
              }}
              className={`inline-flex cursor-pointer items-center gap-1 rounded-md px-2 py-0.5 transition-colors ${
                scope === "local"
                  ? "bg-background font-medium text-foreground shadow-sm"
                  : "text-muted-foreground hover:text-foreground"
              }`}
            >
              <span>
                <Trans>Local repos</Trans>
              </span>
              {changedRepos.length > 0 ? (
                <span className="rounded bg-emerald-500/20 px-1 font-mono text-[10px] leading-tight text-emerald-300">
                  {changedRepos.length}
                </span>
              ) : null}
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

      {commitNotice ? (
        <div
          data-testid="diff-commit-notice"
          className={`flex flex-col gap-2 rounded-lg border px-3 py-2 text-[12px] ${
            commitNotice.tone === "ok"
              ? "border-emerald-500/40 bg-emerald-500/10 text-emerald-300"
              : "border-rose-500/40 bg-rose-500/10 text-rose-300"
          }`}
        >
          <div>{commitNotice.text}</div>
          {pendingUpstream ? (
            <div
              data-testid="diff-upstream-fallback"
              className="flex flex-wrap items-center gap-2 pt-0.5 text-foreground"
            >
              <span className="shrink-0 text-[11px] text-rose-200/85">目标远端分支</span>
              {pendingUpstream.remoteBranches.length > 0 && !pendingCustomMode ? (
                <select
                  data-testid="diff-upstream-select"
                  value={pendingTargetBranch}
                  onChange={(event) => {
                    if (event.target.value === "__custom__") {
                      setPendingCustomMode(true);
                      setPendingTargetBranch(pendingUpstream.branch);
                    } else {
                      setPendingTargetBranch(event.target.value);
                    }
                  }}
                  className="h-7 min-w-[180px] flex-1 rounded-md border border-border/70 bg-background px-2 font-mono text-[11px] text-foreground outline-none focus:border-sky-500/70"
                >
                  {pendingUpstream.remoteBranches.map((branchName) => (
                    <option key={branchName} value={branchName}>
                      origin/{branchName}
                    </option>
                  ))}
                  <option value="__custom__">自定义分支名…</option>
                </select>
              ) : (
                <input
                  type="text"
                  data-testid="diff-upstream-input"
                  value={pendingTargetBranch}
                  onChange={(event) => setPendingTargetBranch(event.target.value)}
                  placeholder="输入远端分支名（不含 origin/）"
                  className="h-7 min-w-[180px] flex-1 rounded-md border border-border/70 bg-background px-2 font-mono text-[11px] text-foreground outline-none focus:border-sky-500/70"
                />
              )}
              {pendingUpstream.remoteBranches.length > 0 && pendingCustomMode ? (
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-7 px-2 text-[11px]"
                  onClick={() => {
                    setPendingCustomMode(false);
                    setPendingTargetBranch(pendingUpstream.remoteBranches[0] ?? pendingUpstream.branch);
                  }}
                >
                  返回列表
                </Button>
              ) : null}
              <Button
                variant="default"
                size="sm"
                data-testid="diff-upstream-push-btn"
                disabled={bindingPush || !pendingTargetBranch.trim()}
                onClick={() => void submitPendingUpstreamPush()}
                className="h-7 gap-1 px-2.5 text-[11px]"
              >
                <Upload className="size-3" />
                <span>{bindingPush ? "推送中…" : "推送并绑定"}</span>
              </Button>
            </div>
          ) : null}
        </div>
      ) : null}

      {scope === "local" ? (
        localLoading && changedRepos.length === 0 ? (
          <div className="rounded-xl border border-dashed border-border/70 p-6 text-center text-body-sm text-muted-foreground">
            <Trans>Scanning local repositories…</Trans>
          </div>
        ) : localError ? (
          <div className="rounded-xl border border-dashed border-rose-500/40 p-6 text-center text-body-sm text-rose-300">
            {localError}
          </div>
        ) : changedRepos.length === 0 ? (
          <div
            data-testid="diff-local-empty"
            className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-border/70 p-6 text-center text-body-sm text-muted-foreground"
          >
            <div>当前没有待提交的本地改动（lockfile 已自动忽略）。</div>
            {turns.length > 0 ? (
              <Button
                variant="outline"
                size="sm"
                className="h-7 px-2.5 text-[12px]"
                onClick={() => setScope("all")}
              >
                查看对话历史快照
              </Button>
            ) : null}
          </div>
        ) : (
          <div className="space-y-4 pb-4">
            {changedRepos.map((repo) => {
              const repoTotals = sumFileChanges(repo.files);
              const isCollapsed = collapsedRepos[repo.path] === true;
              const isCommitOpen = commitTargetPath === repo.path;
              const isBusy = committingPath === repo.path;
              const aheadCount = repo.ahead ?? 0;
              return (
                <section
                  key={repo.path}
                  data-testid="diff-project-group"
                  data-repo-name={repo.name}
                  className="overflow-hidden rounded-2xl border border-border/80 bg-muted/15"
                >
                  <div className="flex flex-wrap items-center gap-2 border-b border-border/60 bg-muted/40 px-3 py-2.5 text-[12px]">
                    <button
                      type="button"
                      aria-expanded={!isCollapsed}
                      onClick={() =>
                        setCollapsedRepos((prev) => ({
                          ...prev,
                          [repo.path]: !isCollapsed,
                        }))
                      }
                      title={repo.path}
                      className="flex min-w-0 flex-1 cursor-pointer flex-wrap items-center gap-2 text-left outline-none"
                    >
                      <ChevronDown
                        aria-hidden
                        size={14}
                        strokeWidth={1.8}
                        className={`shrink-0 text-muted-foreground transition-transform duration-150 ${
                          isCollapsed ? "-rotate-90" : "rotate-0"
                        }`}
                      />
                      <span className="font-semibold text-foreground">{repo.name}</span>
                      <span className="inline-flex items-center gap-1 rounded-md border border-border/60 bg-background/70 px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground">
                        <GitBranch className="size-3 shrink-0" />
                        <span>{repo.branch}</span>
                      </span>
                      <span className="inline-flex items-center gap-1.5 font-mono text-[11px] tabular-nums">
                        <span className="text-emerald-400">+{repoTotals.additions}</span>
                        <span className="text-rose-400">-{repoTotals.deletions}</span>
                        <span className="text-muted-foreground">· {repo.files.length} 文件</span>
                      </span>
                      {repo.upstream === null ? (
                        <span className="rounded-md bg-amber-500/15 px-1.5 py-0.5 text-[11px] text-amber-300">
                          未绑定远端
                        </span>
                      ) : null}
                      {aheadCount > 0 ? (
                        <span className="rounded-md bg-amber-500/15 px-1.5 py-0.5 text-[11px] text-amber-300">
                          待推送 {aheadCount}
                        </span>
                      ) : null}
                    </button>
                    <Button
                      variant={isCommitOpen ? "default" : "outline"}
                      size="sm"
                      data-testid="diff-project-push-btn"
                      disabled={isBusy}
                      onClick={() => openCommitBar(repo)}
                      className="h-7 shrink-0 gap-1.5 px-2.5 text-[12px] font-medium"
                    >
                      <Upload className="size-3.5" />
                      <span>{isBusy ? "推送中…" : "提交并推送"}</span>
                    </Button>
                  </div>

                  {isCommitOpen ? (
                    <div
                      data-testid="diff-commit-bar"
                      className="flex flex-col gap-2 border-b border-border/60 bg-background/70 px-3 py-2.5"
                    >
                      <div className="text-[11px] text-muted-foreground">
                        将暂存当前列出的 {repo.files.length} 个文件，提交并推送到{" "}
                        <strong className="text-foreground">
                          {repo.upstream ?? (targetBranch ? `origin/${targetBranch}` : repo.branch)}
                        </strong>
                        （lockfile 已自动忽略）
                      </div>
                      {repo.upstream === null ? (
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="shrink-0 text-[11px] text-amber-300">
                            目标远端分支
                          </span>
                          {(repo.remoteBranches?.length ?? 0) > 0 && !customBranchMode ? (
                            <select
                              data-testid="diff-target-branch-select"
                              value={targetBranch}
                              onChange={(event) => {
                                if (event.target.value === "__custom__") {
                                  setCustomBranchMode(true);
                                  setTargetBranch(repo.branch);
                                } else {
                                  setTargetBranch(event.target.value);
                                }
                              }}
                              className="h-7 min-w-[200px] flex-1 rounded-md border border-border/70 bg-background px-2 font-mono text-[11px] text-foreground outline-none focus:border-sky-500/70"
                            >
                              {repo.remoteBranches?.map((branchName) => (
                                <option key={branchName} value={branchName}>
                                  origin/{branchName}
                                </option>
                              ))}
                              <option value="__custom__">自定义分支名…</option>
                            </select>
                          ) : (
                            <input
                              type="text"
                              data-testid="diff-target-branch-input"
                              value={targetBranch}
                              onChange={(event) => setTargetBranch(event.target.value)}
                              placeholder="输入远端分支名（不含 origin/）"
                              className="h-7 min-w-[200px] flex-1 rounded-md border border-border/70 bg-background px-2 font-mono text-[11px] text-foreground outline-none focus:border-sky-500/70"
                            />
                          )}
                          {(repo.remoteBranches?.length ?? 0) > 0 && customBranchMode ? (
                            <Button
                              variant="ghost"
                              size="sm"
                              className="h-7 px-2 text-[11px]"
                              onClick={() => {
                                setCustomBranchMode(false);
                                setTargetBranch(repo.remoteBranches?.[0] ?? repo.branch);
                              }}
                            >
                              返回列表
                            </Button>
                          ) : null}
                        </div>
                      ) : null}
                      <div className="flex items-center gap-2">
                        <input
                          type="text"
                          data-testid="diff-commit-input"
                          value={commitMessage}
                          autoFocus
                          onChange={(event) => setCommitMessage(event.target.value)}
                          onKeyDown={(event) => {
                            if (event.key === "Enter") {
                              event.preventDefault();
                              if (!isBusy && commitMessage.trim()) {
                                void submitCommitAndPush(repo);
                              }
                            } else if (event.key === "Escape") {
                              event.preventDefault();
                              event.stopPropagation();
                              setCommitTargetPath(null);
                            }
                          }}
                          placeholder="输入简体中文提交说明，回车直接提交并推送"
                          className="h-8 min-w-0 flex-1 rounded-lg border border-border/70 bg-background px-2.5 text-[12px] text-foreground outline-none focus:border-sky-500/70"
                        />
                        <Button
                          variant="ghost"
                          size="sm"
                          className="h-8 px-2.5 text-[12px]"
                          disabled={isBusy}
                          onClick={() => setCommitTargetPath(null)}
                        >
                          取消
                        </Button>
                        <Button
                          variant="default"
                          size="sm"
                          data-testid="diff-commit-push-btn"
                          className="h-8 gap-1 px-3 text-[12px]"
                          disabled={isBusy || !commitMessage.trim()}
                          onClick={() => void submitCommitAndPush(repo)}
                        >
                          <Upload className="size-3.5" />
                          <span>{isBusy ? "推送中…" : "确认推送"}</span>
                        </Button>
                      </div>
                    </div>
                  ) : null}

                  {!isCollapsed ? (
                    <div className="space-y-3 p-3">
                      {repo.files.map((file) => (
                        <DiffFileSection
                          key={`local:${repo.path}:${file.path}`}
                          file={file}
                          layout={layout}
                          splitRatio={splitRatio}
                          onSplitRatioChange={setSplitRatio}
                          focused={focusPath === file.path}
                          defaultOpen={!focusPath || focusPath === file.path}
                        />
                      ))}
                    </div>
                  ) : null}
                </section>
              );
            })}
          </div>
        )
      ) : historyFiles.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border/70 p-6 text-center text-body-sm text-muted-foreground">
          <Trans>No file changes to review yet.</Trans>
        </div>
      ) : (
        <div className="space-y-3 pb-4">
          {projects.length > 0 ? (
            <div
              data-testid="diff-history-banner"
              className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-1.5 text-[11px] text-amber-200/90"
            >
              <span>当前展示对话历史快照，并非磁盘工作区最新实时 diff</span>
              <button
                type="button"
                className="cursor-pointer font-medium text-amber-300 underline underline-offset-2 hover:text-amber-200"
                onClick={() => {
                  setScope("local");
                  void loadLocalRepos();
                }}
              >
                查看实时改动
              </button>
            </div>
          ) : null}
          {historyFiles.map((file) => (
            <DiffFileSection
              key={`${scope}:${activeMessageId ?? "all"}:${file.path}`}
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
