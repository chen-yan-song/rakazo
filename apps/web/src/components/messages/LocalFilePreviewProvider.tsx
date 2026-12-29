import type { LocalFileOpener, LocalFileTarget } from "@rakazo/chat-ui/web";
import {
  ChatMarkdown,
  HighlightedCodePreview,
  LocalFileOpenerProvider,
  resolveWorkspaceRelativePath,
} from "@rakazo/chat-ui/web";
import type { RakazoDesktopLocalFilePreview } from "@rakazo/contracts";
import { fileSizeParts } from "@rakazo/core";
import { Button, Spinner } from "@rakazo/ui-web";
import {
  ArrowLeft,
  Check,
  Code2,
  Copy,
  Download,
  ExternalLink,
  File,
  FileText,
  Folder,
  FolderOpen,
  Maximize2,
  Minimize2,
  Pencil,
  Save,
  X,
} from "lucide-react";
import type { ReactNode, PointerEvent as ReactPointerEvent } from "react";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react";
import { useCopyText } from "../../lib/copy-text";
import { desktopBridge } from "../../lib/platform/desktop";
import type { createSpaceRpc } from "../../lib/query/rpc";
import { IconTooltip } from "../IconTooltip";
import { Notice } from "../Notice";
import { PdfViewer } from "./PdfViewer";
import { SandboxedHtmlViewer } from "./SandboxedHtmlViewer";

const WIDTH_STORAGE_KEY = "rakazo:local-file-preview-width";
const DEFAULT_WIDTH = 520;
const MIN_WIDTH = 360;
const MAX_WIDTH = 960;

export type LocalFileWorkspaceContext = {
  botId: string;
  rpc: ReturnType<typeof createSpaceRpc>;
};

type DrawerEntry = {
  target: LocalFileTarget;
  workspace?: LocalFileWorkspaceContext;
};

type OpenWithWorkspaceFn = (target: LocalFileTarget, workspace?: LocalFileWorkspaceContext) => void;

const OpenWithWorkspaceContext = createContext<OpenWithWorkspaceFn | null>(null);

/**
 * 在消息/面板作用域内绑定 Bot 工作区上下文，让该区域内点击的
 * `shared/...`、`bots/...` 或容器内 `/tmp/...` 路径能直接通过 rpc.computer 读取预览。
 */
export function LocalFileWorkspaceScope({
  botId,
  rpc,
  baseDir,
  children,
}: {
  botId: string | undefined;
  rpc: ReturnType<typeof createSpaceRpc> | undefined;
  /** 当前正在预览的文档所在目录，用于解析 MD 内 `./xxx`、`../xxx` 等相对链接 */
  baseDir?: string;
  children: ReactNode;
}) {
  const openWithWorkspace = useContext(OpenWithWorkspaceContext);
  const opener = useMemo<LocalFileOpener | null>(() => {
    if (!openWithWorkspace) return null;
    const workspace = botId && rpc ? { botId, rpc } : undefined;
    return {
      onPreview: (target) => {
        if (target.scope === "workspace" && baseDir) {
          const resolvedPath = resolveWorkspaceRelativePath(baseDir, target.path);
          openWithWorkspace({ ...target, path: resolvedPath }, workspace);
          return;
        }
        openWithWorkspace(target, workspace);
      },
    };
  }, [baseDir, botId, openWithWorkspace, rpc]);

  if (!opener) return <>{children}</>;
  return <LocalFileOpenerProvider value={opener}>{children}</LocalFileOpenerProvider>;
}

function readSavedWidth(): number {
  try {
    const saved = Number(localStorage.getItem(WIDTH_STORAGE_KEY));
    if (Number.isFinite(saved) && saved >= MIN_WIDTH) return Math.min(MAX_WIDTH, saved);
  } catch {
    // 忽略本地存储不可用的场景
  }
  return DEFAULT_WIDTH;
}

function formatSize(bytes: number): string {
  const parts = fileSizeParts(bytes);
  return parts ? `${parts.amount} ${parts.unit}` : `${bytes} B`;
}

function fileExtension(filePath: string): string {
  const base = filePath.split(/[\\/]/).at(-1) ?? "";
  const dotIndex = base.lastIndexOf(".");
  return dotIndex >= 0 ? base.slice(dotIndex + 1).toLowerCase() : "";
}

function inferCodeLanguage(filePath: string): string {
  const ext = fileExtension(filePath);
  const map: Record<string, string> = {
    ts: "typescript",
    tsx: "tsx",
    js: "javascript",
    jsx: "jsx",
    mjs: "javascript",
    cjs: "javascript",
    vue: "markup",
    html: "markup",
    htm: "markup",
    xml: "markup",
    svg: "markup",
    css: "css",
    scss: "css",
    less: "css",
    json: "json",
    jsonc: "json",
    json5: "json",
    py: "python",
    sh: "bash",
    zsh: "bash",
    bash: "bash",
    yml: "yaml",
    yaml: "yaml",
    md: "markdown",
    markdown: "markdown",
    sql: "sql",
    go: "go",
    rs: "rust",
    java: "java",
  };
  return map[ext] ?? "typescript";
}

function imageMimeForExt(ext: string): string | null {
  const map: Record<string, string> = {
    png: "image/png",
    jpg: "image/jpeg",
    jpeg: "image/jpeg",
    gif: "image/gif",
    webp: "image/webp",
    bmp: "image/bmp",
    ico: "image/x-icon",
    svg: "image/svg+xml",
  };
  return map[ext] ?? null;
}

function decodeBase64ToBytes(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function buildEditorUrl(target: LocalFileTarget): string {
  const normalized = target.path.replace(/\\/g, "/");
  const prefix = normalized.startsWith("/") ? "" : "/";
  const lineSuffix = target.line
    ? `:${target.line}${target.column ? `:${target.column}` : ""}`
    : "";
  return `cursor://file${prefix}${encodeURI(normalized)}${lineSuffix}`;
}

function parentDirectoryOf(filePath: string): string | null {
  const cleaned = filePath.replace(/[\\/]+$/, "");
  const index = Math.max(cleaned.lastIndexOf("/"), cleaned.lastIndexOf("\\"));
  if (index < 0) return null;
  if (index === 0) return cleaned.startsWith("/") ? "/" : null;
  return cleaned.slice(0, index);
}

function shortNameOf(filePath: string): string {
  const cleaned = filePath.replace(/[\\/]+$/, "");
  return cleaned.split(/[\\/]/).at(-1) || cleaned;
}

type PreviewPayload = RakazoDesktopLocalFilePreview & {
  source?: "host" | "workspace";
};

function classifyWorkspaceKind(filePath: string): {
  kind: "markdown" | "html" | "pdf" | "image" | "code" | "text" | "binary";
  mimeType: string;
} {
  const ext = fileExtension(filePath);
  if (ext === "md" || ext === "markdown" || ext === "mdx") {
    return { kind: "markdown", mimeType: "text/markdown" };
  }
  if (ext === "html" || ext === "htm") return { kind: "html", mimeType: "text/html" };
  if (ext === "pdf") return { kind: "pdf", mimeType: "application/pdf" };
  const imgMime = imageMimeForExt(ext);
  if (imgMime) return { kind: "image", mimeType: imgMime };
  if (ext === "txt" || ext === "log" || ext === "csv" || ext === "tsv") {
    return { kind: "text", mimeType: "text/plain" };
  }
  if (["zip", "tar", "gz", "dmg", "pkg", "exe", "docx", "xlsx", "pptx"].includes(ext)) {
    return { kind: "binary", mimeType: "application/octet-stream" };
  }
  return { kind: "code", mimeType: "text/plain" };
}

/** 通过 Bot 的计算机接口只读读取工作区文件或目录预览；失败时自动在上级目录按前缀容错匹配。 */
async function readWorkspacePreview(
  workspace: LocalFileWorkspaceContext,
  rawPath: string,
  allowParentFallback = true,
): Promise<PreviewPayload> {
  const normalizedPath = rawPath.replace(/^\/home\/rakazo\/?/, "") || "/";
  const name = shortNameOf(normalizedPath) || normalizedPath;
  const parentPath = parentDirectoryOf(normalizedPath) ?? undefined;
  const isExplicitDir = normalizedPath === "/" || normalizedPath.endsWith("/");

  const tryResolveFromParentDirectory = async (
    originalMessage: string,
  ): Promise<PreviewPayload> => {
    if (allowParentFallback && parentPath && name) {
      try {
        const siblings = await workspace.rpc.computer.files({
          botId: workspace.botId,
          path: parentPath,
        });
        const prefix = name.toLowerCase();
        const matches = siblings.filter((entry) =>
          shortNameOf(entry.path).toLowerCase().startsWith(prefix),
        );
        if (matches.length === 1 && matches[0] && matches[0].path !== normalizedPath) {
          return readWorkspacePreview(workspace, matches[0].path, false);
        }
        if (matches.length > 1) {
          const sorted = [...matches].sort((a, b) => {
            if ((a.kind === "dir") !== (b.kind === "dir")) return a.kind === "dir" ? -1 : 1;
            return a.path.localeCompare(b.path);
          });
          return {
            ok: true,
            source: "workspace",
            path: parentPath,
            name: shortNameOf(parentPath) || parentPath,
            kind: "directory",
            mimeType: "inode/directory",
            size: 0,
            entries: sorted.map((entry) => ({
              name: shortNameOf(entry.path),
              path: entry.path,
              isDirectory: entry.kind === "dir",
              size: entry.size,
            })),
          };
        }
      } catch {
        // 读取上级目录失败则退回友好报错
      }
    }
    const isServerError = /internal server error/i.test(originalMessage);
    const isNotFound = /not found|ENOENT/i.test(originalMessage) || isServerError;
    return {
      ok: false,
      source: "workspace",
      path: normalizedPath,
      reason: isNotFound ? "not_found" : "error",
      message: isNotFound
        ? `未找到「${normalizedPath}」，请确认路径是否存在或浏览上级目录`
        : originalMessage,
      parentPath,
    };
  };

  const loadDirectory = async (): Promise<PreviewPayload> => {
    const entries = await workspace.rpc.computer.files({
      botId: workspace.botId,
      path: normalizedPath,
    });
    const sorted = [...entries].sort((a, b) => {
      if ((a.kind === "dir") !== (b.kind === "dir")) return a.kind === "dir" ? -1 : 1;
      return a.path.localeCompare(b.path);
    });
    return {
      ok: true,
      source: "workspace",
      path: normalizedPath,
      name,
      kind: "directory",
      mimeType: "inode/directory",
      size: 0,
      entries: sorted.map((entry) => ({
        name: shortNameOf(entry.path),
        path: entry.path,
        isDirectory: entry.kind === "dir",
        size: entry.size,
      })),
    };
  };

  if (isExplicitDir) {
    try {
      return await loadDirectory();
    } catch (error) {
      return {
        ok: false,
        source: "workspace",
        path: normalizedPath,
        reason: "error",
        message: error instanceof Error ? error.message : "读取 Bot 工作区目录失败",
        parentPath,
      };
    }
  }

  // 若无扩展名且非知名文本文件，优先按目录尝试读取，避免目录名点击报 readFile 错
  const ext = fileExtension(normalizedPath);
  const baseName = shortNameOf(normalizedPath);
  if (!ext && !["README", "Dockerfile", "Makefile", "LICENSE"].includes(baseName)) {
    try {
      return await loadDirectory();
    } catch {
      // 非目录或读取目录失败时继续按普通文件尝试读取
    }
  }

  const { kind, mimeType } = classifyWorkspaceKind(normalizedPath);
  if (kind === "image" || kind === "pdf") {
    try {
      const result = await workspace.rpc.computer.downloadFile({
        botId: workspace.botId,
        path: normalizedPath,
      });
      return {
        ok: true,
        source: "workspace",
        path: normalizedPath,
        name,
        kind,
        mimeType,
        size: Math.floor((result.contentBase64.length * 3) / 4),
        base64: result.contentBase64,
      };
    } catch (error) {
      return {
        ok: false,
        source: "workspace",
        path: normalizedPath,
        reason: "error",
        message:
          error instanceof Error ? error.message : "读取 Bot 工作区文件失败（请确认电脑已启动）",
        parentPath,
      };
    }
  }

  if (kind === "binary") {
    return {
      ok: true,
      source: "workspace",
      path: normalizedPath,
      name,
      kind: "binary",
      mimeType,
      size: 0,
    };
  }

  try {
    const result = await workspace.rpc.computer.readFile({
      botId: workspace.botId,
      path: normalizedPath,
    });
    return {
      ok: true,
      source: "workspace",
      path: result.path || normalizedPath,
      name,
      kind,
      mimeType,
      size: result.content.length,
      text: result.content,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : "读取 Bot 工作区文件失败";
    // 若实际是目录，则自动切换为目录浏览
    if (/directory|EISDIR/i.test(message)) {
      try {
        return await loadDirectory();
      } catch {
        // 保留原始错误信息返回
      }
    }
    if (/not a text file/i.test(message)) {
      return {
        ok: true,
        source: "workspace",
        path: normalizedPath,
        name,
        kind: "binary",
        mimeType: "application/octet-stream",
        size: 0,
      };
    }
    const isNotFound = /not found|ENOENT/i.test(message);
    if (isNotFound || /internal server error/i.test(message)) {
      return tryResolveFromParentDirectory(message);
    }
    return {
      ok: false,
      source: "workspace",
      path: normalizedPath,
      reason: "error",
      message,
      parentPath,
    };
  }
}

/**
 * 全局文件右侧分屏预览容器：
 * - `scope: "workspace"`（如 `shared/需求资料/.../需求.md`）：直接通过 Bot 计算机接口预览；
 * - `scope: "host"`（如 `/Users/...`、`~/...`）：在 Desktop 客户端通过本地安全 IPC 预览；若本机不存在且有 Bot 上下文，自动回退尝试 Bot 工作区。
 */
export function LocalFilePreviewProvider({ children }: { children: ReactNode }) {
  const [current, setCurrent] = useState<DrawerEntry | null>(null);
  const [history, setHistory] = useState<DrawerEntry[]>([]);
  const [width, setWidth] = useState<number>(readSavedWidth);
  const [dragging, setDragging] = useState(false);
  const dragRef = useRef<{ x: number; width: number } | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem(WIDTH_STORAGE_KEY, String(width));
    } catch {
      // 忽略本地存储不可用的场景
    }
  }, [width]);

  const openPreviewWithWorkspace = useCallback<OpenWithWorkspaceFn>((target, workspace) => {
    setCurrent((previous) => {
      if (previous && previous.target.path !== target.path) {
        setHistory((prevHistory) => [...prevHistory.slice(-19), previous]);
      }
      return { target, workspace: workspace ?? previous?.workspace };
    });
  }, []);

  const goBack = useCallback(() => {
    setHistory((prevHistory) => {
      if (prevHistory.length === 0) return prevHistory;
      const previous = prevHistory.at(-1) ?? null;
      setCurrent(previous);
      return prevHistory.slice(0, -1);
    });
  }, []);

  const closePreview = useCallback(() => {
    setCurrent(null);
    setHistory([]);
  }, []);

  useEffect(() => {
    if (!current) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        closePreview();
      }
    };
    document.addEventListener("keydown", onKeyDown);
    return () => document.removeEventListener("keydown", onKeyDown);
  }, [current, closePreview]);

  const openInEditor = useCallback(async (target: LocalFileTarget) => {
    const localFile = desktopBridge()?.localFile;
    if (localFile) {
      return localFile.openInEditor(target.path, target.line, target.column);
    }
    window.open(buildEditorUrl(target), "_blank", "noopener,noreferrer");
    return { ok: true };
  }, []);

  const openInSystem = useCallback(async (target: LocalFileTarget) => {
    const localFile = desktopBridge()?.localFile;
    if (!localFile) return { ok: false, error: "请在 Rakazo 桌面客户端中使用系统打开" };
    return localFile.open(target.path);
  }, []);

  const revealInFinder = useCallback(async (target: LocalFileTarget) => {
    const localFile = desktopBridge()?.localFile;
    if (!localFile) return { ok: false, error: "请在 Rakazo 桌面客户端中定位文件" };
    return localFile.reveal(target.path);
  }, []);

  const opener = useMemo<LocalFileOpener>(
    () => ({
      onPreview: (target) => openPreviewWithWorkspace(target),
      onOpen: (target) => {
        void openInSystem(target);
      },
      onReveal: (target) => {
        void revealInFinder(target);
      },
      onOpenInEditor: (target) => {
        void openInEditor(target);
      },
    }),
    [openInEditor, openInSystem, openPreviewWithWorkspace, revealInFinder],
  );

  function stopDrag(event: ReactPointerEvent<HTMLHRElement>) {
    dragRef.current = null;
    setDragging(false);
    if (event.currentTarget.hasPointerCapture(event.pointerId)) {
      event.currentTarget.releasePointerCapture(event.pointerId);
    }
  }

  return (
    <OpenWithWorkspaceContext.Provider value={openPreviewWithWorkspace}>
      <LocalFileOpenerProvider value={opener}>
        <div className="flex h-full min-h-0 min-w-0">
          <div className="min-h-0 min-w-0 flex-1 overflow-hidden">{children}</div>
          {current ? (
            <aside
              data-testid="local-file-preview-drawer"
              aria-label={current.target.displayName}
              style={{ width: `${width}px` }}
              className={`relative flex h-full min-h-0 shrink-0 flex-col overflow-hidden border-s border-border bg-background ${
                dragging ? "" : "transition-[width] duration-150 ease-out"
              }`}
            >
              <hr
                aria-label="调整预览面板宽度"
                aria-orientation="vertical"
                aria-valuemin={MIN_WIDTH}
                aria-valuemax={MAX_WIDTH}
                aria-valuenow={Math.round(width)}
                className="absolute inset-y-0 start-0 z-30 m-0 h-full w-1.5 cursor-col-resize touch-none border-0 bg-transparent hover:bg-border"
                onPointerDown={(event) => {
                  if (event.button !== 0) return;
                  event.preventDefault();
                  event.currentTarget.setPointerCapture(event.pointerId);
                  dragRef.current = { x: event.clientX, width };
                  setDragging(true);
                }}
                onPointerMove={(event) => {
                  const state = dragRef.current;
                  if (!state) return;
                  const delta = state.x - event.clientX;
                  const next = Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, state.width + delta));
                  setWidth(next);
                }}
                onPointerUp={stopDrag}
                onPointerCancel={stopDrag}
              />
              <LocalFileDrawerBody
                entry={current}
                canGoBack={history.length > 0}
                onBack={goBack}
                onClose={closePreview}
                onNavigate={(next) => openPreviewWithWorkspace(next, current.workspace)}
                onOpenInEditor={openInEditor}
                onOpenInSystem={openInSystem}
                onReveal={revealInFinder}
              />
            </aside>
          ) : null}
        </div>
      </LocalFileOpenerProvider>
    </OpenWithWorkspaceContext.Provider>
  );
}

function LocalFileDrawerBody({
  entry,
  canGoBack,
  onBack,
  onClose,
  onNavigate,
  onOpenInEditor,
  onOpenInSystem,
  onReveal,
}: {
  entry: DrawerEntry;
  canGoBack: boolean;
  onBack: () => void;
  onClose: () => void;
  onNavigate: (next: LocalFileTarget) => void;
  onOpenInEditor: (
    target: LocalFileTarget,
  ) => Promise<{ ok: boolean; error?: string; revealedInstead?: boolean }>;
  onOpenInSystem: (
    target: LocalFileTarget,
  ) => Promise<{ ok: boolean; error?: string; revealedInstead?: boolean }>;
  onReveal: (
    target: LocalFileTarget,
  ) => Promise<{ ok: boolean; error?: string; revealedInstead?: boolean }>;
}) {
  const { target, workspace } = entry;
  const localFileApi = desktopBridge()?.localFile;
  const [preview, setPreview] = useState<PreviewPayload | null>(null);
  const [loading, setLoading] = useState(true);
  const [statusTip, setStatusTip] = useState<{ tone: "info" | "error"; text: string } | null>(null);
  const [viewMode, setViewMode] = useState<"rendered" | "source">("rendered");
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState("");
  const [saving, setSaving] = useState(false);
  const [imageFit, setImageFit] = useState(true);
  const [copiedPath, copyPath] = useCopyText();
  const [copiedContent, copyContent] = useCopyText();

  useEffect(() => {
    let cancelled = false;
    setStatusTip(null);
    setViewMode("rendered");
    setEditing(false);
    setDraft("");
    setSaving(false);
    setImageFit(true);

    async function load() {
      setLoading(true);
      if (target.scope === "workspace") {
        if (!workspace) {
          if (!cancelled) {
            setPreview({
              ok: false,
              source: "workspace",
              path: target.path,
              reason: "error",
              message: "未关联到 Bot 工作区，请在对应 Bot 对话中点击打开该文件。",
            });
            setLoading(false);
          }
          return;
        }
        const wsResult = await readWorkspacePreview(workspace, target.path);
        if (!cancelled) {
          setPreview(wsResult);
          setLoading(false);
        }
        return;
      }

      // 宿主机路径：优先读本机文件；若本机不存在且当前处于 Bot 对话中，自动回退尝试 Bot 容器工作区
      if (localFileApi) {
        try {
          const hostResult = await localFileApi.readPreview(target.path);
          if (!hostResult.ok && hostResult.reason === "not_found" && workspace) {
            const fallback = await readWorkspacePreview(workspace, target.path);
            if (fallback.ok) {
              if (!cancelled) {
                setPreview(fallback);
                setLoading(false);
              }
              return;
            }
          }
          if (!cancelled) {
            setPreview({ ...hostResult, source: "host" });
            setLoading(false);
          }
          return;
        } catch (error) {
          if (!cancelled) {
            setPreview({
              ok: false,
              source: "host",
              path: target.path,
              reason: "error",
              message: error instanceof Error ? error.message : "读取本地文件失败",
            });
            setLoading(false);
          }
          return;
        }
      }

      if (workspace) {
        const wsResult = await readWorkspacePreview(workspace, target.path);
        if (wsResult.ok) {
          if (!cancelled) {
            setPreview(wsResult);
            setLoading(false);
          }
          return;
        }
      }

      if (!cancelled) {
        setPreview(null);
        setLoading(false);
      }
    }

    void load();
    return () => {
      cancelled = true;
    };
  }, [localFileApi, target.path, target.scope, workspace]);

  const effectiveSource: "host" | "workspace" = preview?.source ?? target.scope;
  const locationLabel = target.line
    ? `:${target.line}${target.endLine && target.endLine > target.line ? `-${target.endLine}` : ""}`
    : "";

  const pdfBytes = useMemo(() => {
    if (!preview?.ok || preview.kind !== "pdf" || !preview.base64) return null;
    try {
      return decodeBase64ToBytes(preview.base64);
    } catch {
      return null;
    }
  }, [preview]);

  async function runAction(
    action: () => Promise<{ ok: boolean; error?: string; revealedInstead?: boolean }>,
  ) {
    setStatusTip(null);
    const result = await action();
    if (!result.ok) {
      setStatusTip({ tone: "error", text: result.error || "操作失败" });
    } else if (result.revealedInstead) {
      setStatusTip({ tone: "info", text: "检测到可执行脚本，出于安全考虑已在 Finder 中定位显示" });
    }
  }

  const canEdit = Boolean(
    effectiveSource === "workspace" &&
      workspace &&
      preview?.ok &&
      preview.text !== undefined &&
      !preview.truncated &&
      preview.kind !== "directory" &&
      preview.kind !== "binary" &&
      preview.kind !== "image" &&
      preview.kind !== "pdf",
  );
  const isDirty = editing && preview?.ok && draft !== (preview.text ?? "");

  function startEditing() {
    if (!preview?.ok || preview.text === undefined) return;
    setStatusTip(null);
    setDraft(preview.text);
    setEditing(true);
  }

  function cancelEditing() {
    setStatusTip(null);
    setEditing(false);
    setDraft(preview?.ok ? (preview.text ?? "") : "");
  }

  async function saveEditing() {
    if (!workspace || !preview?.ok) return;
    setSaving(true);
    setStatusTip(null);
    try {
      const targetPath = preview.path || target.path;
      const response = await fetch("/api/workspace-file/save", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          botId: workspace.botId,
          path: targetPath,
          content: draft,
        }),
      });
      const data = (await response.json().catch(() => ({}))) as {
        ok?: boolean;
        error?: string;
        size?: number;
      };
      if (!response.ok || !data.ok) {
        setStatusTip({ tone: "error", text: data.error || `保存失败（HTTP ${response.status}）` });
        return;
      }
      setPreview((prev) =>
        prev && prev.ok
          ? {
              ...prev,
              text: draft,
              size: data.size ?? new TextEncoder().encode(draft).byteLength,
            }
          : prev,
      );
      setEditing(false);
      setStatusTip({ tone: "info", text: "已保存文件修改" });
    } catch (error) {
      setStatusTip({
        tone: "error",
        text: error instanceof Error ? error.message : "保存文件失败",
      });
    } finally {
      setSaving(false);
    }
  }

  async function downloadWorkspaceFile() {
    if (!workspace) return;
    setStatusTip(null);
    try {
      const targetPath = preview?.path || target.path;
      const result = await workspace.rpc.computer.downloadFile({
        botId: workspace.botId,
        path: targetPath,
      });
      const bytes = decodeBase64ToBytes(result.contentBase64);
      const blob = new Blob([bytes as BlobPart]);
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = shortNameOf(targetPath);
      anchor.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (error) {
      setStatusTip({
        tone: "error",
        text: error instanceof Error ? error.message : "下载文件失败",
      });
    }
  }

  return (
    <div className="flex h-full min-h-0 flex-col">
      <header className="flex shrink-0 flex-col gap-1.5 border-b border-border px-4 py-3">
        <div className="flex items-center gap-1.5">
          {canGoBack ? (
            <IconTooltip label="返回上一个文件">
              <Button variant="ghost" size="icon-sm" onClick={onBack} aria-label="返回上一个文件">
                <ArrowLeft size={16} />
              </Button>
            </IconTooltip>
          ) : null}
          <div className="flex min-w-0 flex-1 items-center gap-1.5">
            <span className="truncate text-body font-medium text-foreground">
              {shortNameOf(preview?.path || target.path)}
            </span>
            {locationLabel ? (
              <span className="shrink-0 font-mono text-label text-muted-foreground">
                {locationLabel}
              </span>
            ) : null}
            <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 text-[11px] text-muted-foreground">
              {effectiveSource === "workspace" ? "Bot 工作区" : "本机"}
            </span>
          </div>
          <div className="flex shrink-0 items-center gap-0.5">
            {editing ? (
              <>
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-7 px-2 text-label"
                  disabled={saving}
                  onClick={cancelEditing}
                >
                  取消
                </Button>
                <Button
                  variant="default"
                  size="sm"
                  data-testid="local-file-save-btn"
                  className="h-7 gap-1 px-2.5 text-label"
                  disabled={saving || !isDirty}
                  onClick={() => void saveEditing()}
                >
                  <Save size={13} />
                  {saving ? "保存中…" : "保存"}
                </Button>
              </>
            ) : (
              <>
                {canEdit ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    data-testid="local-file-edit-btn"
                    className="h-7 gap-1 px-2 text-label"
                    onClick={startEditing}
                  >
                    <Pencil size={13} />
                    编辑
                  </Button>
                ) : null}
                {preview?.ok && (preview.kind === "markdown" || preview.kind === "html") ? (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="h-7 px-2 text-label"
                    onClick={() =>
                      setViewMode((mode) => (mode === "rendered" ? "source" : "rendered"))
                    }
                  >
                    {viewMode === "rendered" ? "源码" : "预览"}
                  </Button>
                ) : null}
              </>
            )}
            {preview?.ok && preview.kind === "image" ? (
              <IconTooltip label={imageFit ? "查看原始大小" : "适应窗口"}>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  onClick={() => setImageFit((value) => !value)}
                  aria-label={imageFit ? "查看原始大小" : "适应窗口"}
                >
                  {imageFit ? <Maximize2 size={15} /> : <Minimize2 size={15} />}
                </Button>
              </IconTooltip>
            ) : null}
            {effectiveSource === "workspace" &&
            workspace &&
            preview?.ok &&
            preview.kind !== "directory" ? (
              <IconTooltip label="下载到本地">
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label="下载到本地"
                  onClick={() => void downloadWorkspaceFile()}
                >
                  <Download size={16} />
                </Button>
              </IconTooltip>
            ) : null}
            {effectiveSource === "host" ? (
              <>
                <IconTooltip label="在 Cursor 中打开">
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label="在 Cursor 中打开"
                    onClick={() => void runAction(() => onOpenInEditor(target))}
                  >
                    <Code2 size={16} />
                  </Button>
                </IconTooltip>
                {localFileApi ? (
                  <>
                    <IconTooltip label="用系统默认应用打开">
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label="用系统默认应用打开"
                        onClick={() => void runAction(() => onOpenInSystem(target))}
                      >
                        <ExternalLink size={16} />
                      </Button>
                    </IconTooltip>
                    <IconTooltip label="在 Finder 中显示">
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        aria-label="在 Finder 中显示"
                        onClick={() => void runAction(() => onReveal(target))}
                      >
                        <FolderOpen size={16} />
                      </Button>
                    </IconTooltip>
                  </>
                ) : null}
              </>
            ) : null}
            {preview?.ok && preview.text !== undefined ? (
              <IconTooltip label={copiedContent ? "已复制内容" : "复制文件内容"}>
                <Button
                  variant="ghost"
                  size="icon-sm"
                  aria-label={copiedContent ? "已复制内容" : "复制文件内容"}
                  onClick={() => void copyContent(preview.text ?? "")}
                >
                  {copiedContent ? <Check size={16} /> : <Copy size={16} />}
                </Button>
              </IconTooltip>
            ) : null}
            <IconTooltip label="关闭预览">
              <Button variant="ghost" size="icon-sm" aria-label="关闭预览" onClick={onClose}>
                <X size={16} />
              </Button>
            </IconTooltip>
          </div>
        </div>
        <button
          type="button"
          className="flex min-w-0 items-center gap-1.5 text-left text-label text-muted-foreground hover:text-foreground"
          title="点击复制完整路径"
          onClick={() => void copyPath(preview?.path || target.path)}
        >
          <span className="min-w-0 flex-1 truncate font-mono">{preview?.path || target.path}</span>
          <span className="shrink-0">{copiedPath ? "已复制" : "复制路径"}</span>
        </button>
      </header>

      {statusTip ? (
        <div className="min-w-0 max-w-full shrink-0 overflow-hidden px-4 pt-3">
          <Notice
            tone={statusTip.tone === "error" ? "error" : "warning"}
            className="min-w-0 max-w-full overflow-hidden [&_p]:break-all"
          >
            {statusTip.text}
          </Notice>
        </div>
      ) : null}

      {preview?.ok && preview.truncated ? (
        <div className="min-w-0 max-w-full shrink-0 overflow-hidden px-4 pt-3">
          <Notice tone="warning" className="min-w-0 max-w-full overflow-hidden [&_p]:break-all">
            {preview.kind === "directory"
              ? "目录项较多，仅展示前 200 项，可点击在 Finder 中查看全部。"
              : "文件较大，仅展示前 512KB 内容，可点击右上角用系统应用或 Cursor 打开完整文件。"}
          </Notice>
        </div>
      ) : null}

      <div className="relative min-h-0 flex-1 overflow-auto">
        {editing && preview?.ok && preview.text !== undefined ? (
          <textarea
            data-testid="local-file-editor"
            aria-label="编辑文件内容"
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === "Escape") {
                event.preventDefault();
                event.stopPropagation();
                if (!isDirty) cancelEditing();
                return;
              }
              if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "s") {
                event.preventDefault();
                if (isDirty && !saving) void saveEditing();
                return;
              }
              if (event.key === "Tab") {
                event.preventDefault();
                const el = event.currentTarget;
                const start = el.selectionStart;
                const end = el.selectionEnd;
                const next = `${draft.slice(0, start)}  ${draft.slice(end)}`;
                setDraft(next);
                requestAnimationFrame(() => {
                  el.selectionStart = el.selectionEnd = start + 2;
                });
              }
            }}
            spellCheck={false}
            className="h-full min-h-[320px] w-full resize-none border-0 bg-background px-5 py-4 font-mono text-[13px] leading-6 text-foreground outline-none"
          />
        ) : loading ? (
          <div className="flex h-full items-center justify-center text-muted-foreground">
            <Spinner aria-label="正在加载文件预览…" />
          </div>
        ) : !preview && effectiveSource === "host" && !localFileApi ? (
          <div className="flex min-w-0 max-w-full flex-col gap-3 overflow-hidden p-5 text-body-sm text-muted-foreground">
            <Notice tone="warning" className="min-w-0 max-w-full overflow-hidden [&_p]:break-all">
              当前处于浏览器环境，受安全限制无法直接读取本机文件。可在 Rakazo
              桌面客户端中获得完整右侧预览体验。
            </Notice>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" onClick={() => void runAction(() => onOpenInEditor(target))}>
                在 Cursor 中打开
              </Button>
              <Button variant="outline" size="sm" onClick={() => void copyPath(target.path)}>
                {copiedPath ? "已复制路径" : "复制路径"}
              </Button>
            </div>
          </div>
        ) : preview && !preview.ok ? (
          <div className="flex min-w-0 max-w-full flex-col gap-3 overflow-hidden p-5">
            <Notice tone="error" className="min-w-0 max-w-full overflow-hidden [&_p]:break-all">
              {preview.message}
            </Notice>
            <div className="flex flex-wrap gap-2">
              {preview.parentPath ? (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    onNavigate({
                      path: preview.parentPath!,
                      scope: effectiveSource,
                      displayName: shortNameOf(preview.parentPath!),
                    })
                  }
                >
                  浏览上级目录
                </Button>
              ) : null}
              {effectiveSource === "host" && localFileApi ? (
                <Button
                  variant="outline"
                  size="sm"
                  onClick={() => void runAction(() => onReveal(target))}
                >
                  在 Finder 中定位
                </Button>
              ) : null}
              <Button variant="outline" size="sm" onClick={() => void copyPath(target.path)}>
                {copiedPath ? "已复制路径" : "复制路径"}
              </Button>
            </div>
          </div>
        ) : preview?.ok && preview.kind === "markdown" && preview.text !== undefined ? (
          viewMode === "rendered" ? (
            <article className="px-5 py-4 text-body text-foreground">
              <LocalFileWorkspaceScope
                botId={workspace?.botId}
                rpc={workspace?.rpc}
                baseDir={parentDirectoryOf(preview.path) ?? undefined}
              >
                <ChatMarkdown>{preview.text}</ChatMarkdown>
              </LocalFileWorkspaceScope>
            </article>
          ) : (
            <HighlightedCodePreview
              code={preview.text}
              language="markdown"
              highlightLine={target.line}
              highlightEndLine={target.endLine}
            />
          )
        ) : preview?.ok && preview.kind === "html" && preview.text !== undefined ? (
          viewMode === "rendered" ? (
            <SandboxedHtmlViewer html={preview.text} title={preview.name} onEscape={onClose} />
          ) : (
            <HighlightedCodePreview
              code={preview.text}
              language="markup"
              highlightLine={target.line}
              highlightEndLine={target.endLine}
            />
          )
        ) : preview?.ok && (preview.kind === "code" || preview.kind === "text") ? (
          <HighlightedCodePreview
            code={preview.text ?? ""}
            language={inferCodeLanguage(preview.path)}
            highlightLine={target.line}
            highlightEndLine={target.endLine}
          />
        ) : preview?.ok && preview.kind === "image" && preview.base64 ? (
          <div className="flex min-h-full items-center justify-center p-4">
            <img
              src={`data:${preview.mimeType};base64,${preview.base64}`}
              alt={preview.name}
              className={
                imageFit ? "max-h-full max-w-full rounded-md object-contain" : "max-w-none"
              }
            />
          </div>
        ) : preview?.ok && preview.kind === "pdf" && pdfBytes ? (
          <PdfViewer bytes={pdfBytes} title={preview.name} />
        ) : preview?.ok && preview.kind === "directory" ? (
          <div className="flex flex-col divide-y divide-border">
            {parentDirectoryOf(preview.path) ? (
              <button
                type="button"
                className="flex items-center gap-2.5 px-4 py-2.5 text-left text-body-sm text-muted-foreground hover:bg-accent hover:text-foreground"
                onClick={() => {
                  const parent = parentDirectoryOf(preview.path);
                  if (parent) {
                    onNavigate({
                      path: parent,
                      scope: effectiveSource,
                      displayName: shortNameOf(parent),
                    });
                  }
                }}
              >
                <Folder size={15} className="shrink-0" />
                <span>..（上级目录）</span>
              </button>
            ) : null}
            {(preview.entries ?? []).map((item) => (
              <button
                key={item.path}
                type="button"
                className="flex items-center gap-2.5 px-4 py-2.5 text-left text-body-sm text-foreground hover:bg-accent"
                onClick={() =>
                  onNavigate({
                    path: item.path,
                    scope: effectiveSource,
                    displayName: item.name,
                  })
                }
              >
                {item.isDirectory ? (
                  <Folder size={15} className="shrink-0 text-muted-foreground" />
                ) : (
                  <File size={15} className="shrink-0 text-muted-foreground" />
                )}
                <span className="min-w-0 flex-1 truncate">{item.name}</span>
                {!item.isDirectory && item.size > 0 ? (
                  <span className="shrink-0 text-label text-muted-foreground">
                    {formatSize(item.size)}
                  </span>
                ) : null}
              </button>
            ))}
          </div>
        ) : preview?.ok && preview.kind === "binary" ? (
          <div className="flex flex-col gap-3 p-5 text-body-sm text-muted-foreground">
            <div className="flex items-center gap-2 text-foreground">
              <FileText size={18} />
              <span className="font-medium">{preview.name}</span>
              {preview.size > 0 ? (
                <span className="text-label text-muted-foreground">{formatSize(preview.size)}</span>
              ) : null}
            </div>
            <p>该文件为二进制格式，暂不支持抽屉内直接预览。</p>
            <div className="flex flex-wrap gap-2">
              {effectiveSource === "workspace" && workspace ? (
                <Button size="sm" onClick={() => void downloadWorkspaceFile()}>
                  下载到本地
                </Button>
              ) : (
                <>
                  <Button size="sm" onClick={() => void runAction(() => onOpenInSystem(target))}>
                    用系统默认应用打开
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => void runAction(() => onReveal(target))}
                  >
                    在 Finder 中显示
                  </Button>
                </>
              )}
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
