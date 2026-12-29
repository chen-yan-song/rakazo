import { open, readdir, readFile, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type {
  RakazoDesktopLocalFileActionResult,
  RakazoDesktopLocalFileEntry,
  RakazoDesktopLocalFileKind,
  RakazoDesktopLocalFilePreview,
} from "@rakazo/contracts";
import { shell } from "electron";
import { handleIpc } from "../ipc/ipc.js";

// 文本/代码预览最多读取 512KB，避免大日志卡死渲染进程
const MAX_TEXT_PREVIEW_BYTES = 512 * 1024;
// 图片与 PDF 预览上限 20MB
const MAX_BINARY_PREVIEW_BYTES = 20 * 1024 * 1024;
// 目录预览最多返回 200 项
const MAX_DIRECTORY_ENTRIES = 200;
// 未知后缀嗅探前 4KB 判断是否为文本
const BINARY_SNIFF_BYTES = 4096;

// 可执行文件/脚本后缀黑名单：禁止通过 shell.openPath 直接运行，改为在文件管理器中定位
const EXECUTABLE_EXTENSIONS = new Set([
  ".app",
  ".command",
  ".sh",
  ".zsh",
  ".bash",
  ".csh",
  ".ksh",
  ".bat",
  ".cmd",
  ".exe",
  ".msi",
  ".dmg",
  ".pkg",
  ".scr",
  ".vbs",
  ".ps1",
  ".workflow",
  ".scpt",
]);

const MARKDOWN_EXTENSIONS = new Set([".md", ".markdown", ".mdx"]);
const HTML_EXTENSIONS = new Set([".html", ".htm"]);
const PDF_EXTENSIONS = new Set([".pdf"]);

const IMAGE_MIME_TYPES: Record<string, string> = {
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".bmp": "image/bmp",
  ".ico": "image/x-icon",
  ".svg": "image/svg+xml",
};

const CODE_EXTENSIONS = new Set([
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".json",
  ".jsonc",
  ".json5",
  ".vue",
  ".svelte",
  ".py",
  ".rb",
  ".go",
  ".rs",
  ".java",
  ".kt",
  ".kts",
  ".swift",
  ".c",
  ".h",
  ".cc",
  ".cpp",
  ".cxx",
  ".hpp",
  ".cs",
  ".php",
  ".sql",
  ".css",
  ".scss",
  ".sass",
  ".less",
  ".xml",
  ".yaml",
  ".yml",
  ".toml",
  ".ini",
  ".conf",
  ".env",
  ".sh",
  ".zsh",
  ".bash",
  ".fish",
  ".ps1",
  ".bat",
  ".cmd",
  ".dockerfile",
  ".graphql",
  ".gql",
  ".prisma",
  ".proto",
  ".makefile",
  ".cmake",
  ".gradle",
  ".r",
  ".lua",
  ".pl",
  ".scala",
  ".clj",
  ".ex",
  ".exs",
  ".dart",
  ".diff",
  ".patch",
]);

const TEXT_EXTENSIONS = new Set([".txt", ".log", ".csv", ".tsv", ".out", ".err", ".rst"]);

export type LocalFileShellOps = Pick<
  typeof shell,
  "openPath" | "showItemInFolder" | "openExternal"
>;

/** 将用户输入或 file:// URL 规范化为绝对本地路径；非法路径返回 null。 */
export function normalizeLocalFilePath(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.includes("\0")) return null;

  let candidate = trimmed;
  if (/^file:\/\//i.test(candidate)) {
    try {
      candidate = fileURLToPath(candidate);
    } catch {
      return null;
    }
  } else if (candidate === "~" || candidate.startsWith("~/") || candidate.startsWith("~\\")) {
    candidate = path.join(os.homedir(), candidate.slice(1));
  }

  if (!candidate || candidate.includes("\0") || !path.isAbsolute(candidate)) {
    return null;
  }
  return path.resolve(candidate);
}

function fileExtension(filePath: string): string {
  const ext = path.extname(filePath).toLowerCase();
  if (ext) return ext;
  const base = path.basename(filePath).toLowerCase();
  if (base === "dockerfile" || base === "makefile") return `.${base}`;
  if (base.startsWith(".env")) return ".env";
  return "";
}

function isExecutableFile(filePath: string): boolean {
  return EXECUTABLE_EXTENSIONS.has(fileExtension(filePath));
}

function classifyFile(filePath: string): { kind: RakazoDesktopLocalFileKind; mimeType: string } {
  const ext = fileExtension(filePath);
  if (MARKDOWN_EXTENSIONS.has(ext)) return { kind: "markdown", mimeType: "text/markdown" };
  if (HTML_EXTENSIONS.has(ext)) return { kind: "html", mimeType: "text/html" };
  if (PDF_EXTENSIONS.has(ext)) return { kind: "pdf", mimeType: "application/pdf" };
  const imageMime = IMAGE_MIME_TYPES[ext];
  if (imageMime) return { kind: "image", mimeType: imageMime };
  if (CODE_EXTENSIONS.has(ext)) return { kind: "code", mimeType: "text/plain" };
  if (TEXT_EXTENSIONS.has(ext)) return { kind: "text", mimeType: "text/plain" };
  return { kind: "binary", mimeType: "application/octet-stream" };
}

function isErrnoError(error: unknown, code: string): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    (error as { code?: unknown }).code === code
  );
}

async function readPrefixBytes(filePath: string, maxBytes: number): Promise<Buffer> {
  const handle = await open(filePath, "r");
  try {
    const buffer = Buffer.allocUnsafe(maxBytes);
    const { bytesRead } = await handle.read(buffer, 0, maxBytes, 0);
    return buffer.subarray(0, bytesRead);
  } finally {
    await handle.close();
  }
}

async function readDirectoryEntries(dirPath: string): Promise<{
  entries: RakazoDesktopLocalFileEntry[];
  truncated: boolean;
}> {
  const dirents = await readdir(dirPath, { withFileTypes: true });
  const sorted = [...dirents].sort((a, b) => {
    if (a.isDirectory() !== b.isDirectory()) return a.isDirectory() ? -1 : 1;
    return a.name.localeCompare(b.name);
  });
  const truncated = sorted.length > MAX_DIRECTORY_ENTRIES;
  const slice = sorted.slice(0, MAX_DIRECTORY_ENTRIES);
  const entries: RakazoDesktopLocalFileEntry[] = await Promise.all(
    slice.map(async (entry) => {
      const entryPath = path.join(dirPath, entry.name);
      let size = 0;
      if (!entry.isDirectory()) {
        try {
          size = (await stat(entryPath)).size;
        } catch {
          size = 0;
        }
      }
      return {
        name: entry.name,
        path: entryPath,
        isDirectory: entry.isDirectory(),
        size,
      };
    }),
  );
  return { entries, truncated };
}

/** 只读读取本地文件或目录的预览数据。 */
export async function readLocalFilePreview(
  rawPath: unknown,
): Promise<RakazoDesktopLocalFilePreview> {
  const resolved = normalizeLocalFilePath(rawPath);
  if (!resolved) {
    return {
      ok: false,
      path: typeof rawPath === "string" ? rawPath : "",
      reason: "invalid_path",
      message: "无效的本地路径",
    };
  }

  let info: Awaited<ReturnType<typeof stat>>;
  try {
    info = await stat(resolved);
  } catch (error) {
    if (isErrnoError(error, "ENOENT") || isErrnoError(error, "ENOTDIR")) {
      return {
        ok: false,
        path: resolved,
        reason: "not_found",
        message: "文件或目录不存在",
        parentPath: path.dirname(resolved),
      };
    }
    if (isErrnoError(error, "EACCES") || isErrnoError(error, "EPERM")) {
      return {
        ok: false,
        path: resolved,
        reason: "permission_denied",
        message: "没有权限读取该路径",
        parentPath: path.dirname(resolved),
      };
    }
    return {
      ok: false,
      path: resolved,
      reason: "error",
      message: error instanceof Error ? error.message : "读取本地文件失败",
      parentPath: path.dirname(resolved),
    };
  }

  const name = path.basename(resolved) || resolved;
  if (info.isDirectory()) {
    try {
      const { entries, truncated } = await readDirectoryEntries(resolved);
      return {
        ok: true,
        path: resolved,
        name,
        kind: "directory",
        mimeType: "inode/directory",
        size: info.size,
        entries,
        truncated,
      };
    } catch (error) {
      return {
        ok: false,
        path: resolved,
        reason: isErrnoError(error, "EACCES") ? "permission_denied" : "error",
        message: error instanceof Error ? error.message : "读取目录内容失败",
        parentPath: path.dirname(resolved),
      };
    }
  }

  let { kind, mimeType } = classifyFile(resolved);
  const executable = isExecutableFile(resolved);

  try {
    if (kind === "image" || kind === "pdf") {
      if (info.size > MAX_BINARY_PREVIEW_BYTES) {
        return {
          ok: false,
          path: resolved,
          reason: "too_large",
          message: `文件超过 ${Math.round(MAX_BINARY_PREVIEW_BYTES / 1024 / 1024)}MB 预览上限，请使用系统应用打开`,
          parentPath: path.dirname(resolved),
        };
      }
      const bytes = await readFile(resolved);
      return {
        ok: true,
        path: resolved,
        name,
        kind,
        mimeType,
        size: info.size,
        base64: bytes.toString("base64"),
        executable,
      };
    }

    if (kind === "binary") {
      const sample = await readPrefixBytes(resolved, Math.min(info.size, BINARY_SNIFF_BYTES));
      if (!sample.includes(0)) {
        kind = "text";
        mimeType = "text/plain";
      } else {
        return {
          ok: true,
          path: resolved,
          name,
          kind: "binary",
          mimeType,
          size: info.size,
          executable,
        };
      }
    }

    const truncated = info.size > MAX_TEXT_PREVIEW_BYTES;
    const bytes = truncated
      ? await readPrefixBytes(resolved, MAX_TEXT_PREVIEW_BYTES)
      : await readFile(resolved);
    return {
      ok: true,
      path: resolved,
      name,
      kind,
      mimeType,
      size: info.size,
      text: bytes.toString("utf8"),
      truncated,
      executable,
    };
  } catch (error) {
    return {
      ok: false,
      path: resolved,
      reason: isErrnoError(error, "EACCES") ? "permission_denied" : "error",
      message: error instanceof Error ? error.message : "读取文件内容失败",
      parentPath: path.dirname(resolved),
    };
  }
}

/** 使用系统默认应用打开本地文件或目录；可执行文件/脚本转为在文件管理器中定位显示。 */
export async function openLocalFile(
  rawPath: unknown,
  shellOps: LocalFileShellOps,
): Promise<RakazoDesktopLocalFileActionResult> {
  const resolved = normalizeLocalFilePath(rawPath);
  if (!resolved) return { ok: false, error: "无效的本地路径" };

  let info: Awaited<ReturnType<typeof stat>>;
  try {
    info = await stat(resolved);
  } catch {
    return { ok: false, error: "文件或目录不存在" };
  }

  if (!info.isDirectory() && isExecutableFile(resolved)) {
    shellOps.showItemInFolder(resolved);
    return { ok: true, revealedInstead: true };
  }

  const errorMessage = await shellOps.openPath(resolved);
  if (errorMessage) return { ok: false, error: errorMessage };
  return { ok: true };
}

/** 在 Finder / 资源管理器中定位目标；不存在时回退打开存在的上级目录。 */
export async function revealLocalFile(
  rawPath: unknown,
  shellOps: LocalFileShellOps,
): Promise<RakazoDesktopLocalFileActionResult> {
  const resolved = normalizeLocalFilePath(rawPath);
  if (!resolved) return { ok: false, error: "无效的本地路径" };

  try {
    await stat(resolved);
    shellOps.showItemInFolder(resolved);
    return { ok: true };
  } catch {
    const parent = path.dirname(resolved);
    try {
      await stat(parent);
      const errorMessage = await shellOps.openPath(parent);
      if (errorMessage) return { ok: false, error: errorMessage };
      return { ok: true };
    } catch {
      return { ok: false, error: "文件及上级目录均不存在" };
    }
  }
}

function buildEditorUri(
  scheme: "cursor" | "vscode",
  resolved: string,
  line?: number,
  column?: number,
): string {
  const normalized = resolved.replace(/\\/g, "/");
  const prefix = normalized.startsWith("/") ? "" : "/";
  let lineSuffix = "";
  if (typeof line === "number" && Number.isFinite(line) && line >= 1) {
    lineSuffix = `:${Math.floor(line)}`;
    if (typeof column === "number" && Number.isFinite(column) && column >= 1) {
      lineSuffix += `:${Math.floor(column)}`;
    }
  }
  return `${scheme}://file${prefix}${encodeURI(normalized)}${lineSuffix}`;
}

/** 使用 Cursor（失败时回退 VS Code）打开本地文件并定位到指定行列。 */
export async function openLocalFileInEditor(
  rawPath: unknown,
  line: unknown,
  column: unknown,
  shellOps: LocalFileShellOps,
): Promise<RakazoDesktopLocalFileActionResult> {
  const resolved = normalizeLocalFilePath(rawPath);
  if (!resolved) return { ok: false, error: "无效的本地路径" };

  const safeLine =
    typeof line === "number" && Number.isFinite(line) && line >= 1 ? line : undefined;
  const safeColumn =
    typeof column === "number" && Number.isFinite(column) && column >= 1 ? column : undefined;

  const cursorUri = buildEditorUri("cursor", resolved, safeLine, safeColumn);
  try {
    await shellOps.openExternal(cursorUri);
    return { ok: true };
  } catch {
    const vscodeUri = buildEditorUri("vscode", resolved, safeLine, safeColumn);
    try {
      await shellOps.openExternal(vscodeUri);
      return { ok: true };
    } catch (error) {
      return {
        ok: false,
        error: error instanceof Error ? error.message : "未能唤起 Cursor 或 VS Code",
      };
    }
  }
}

/** 注册本地文件只读预览与系统打开相关 IPC。 */
export function registerLocalFileIpc() {
  handleIpc("desktop.localFile.readPreview", (_event, filePath) => readLocalFilePreview(filePath));
  handleIpc("desktop.localFile.open", (_event, filePath) => openLocalFile(filePath, shell));
  handleIpc("desktop.localFile.reveal", (_event, filePath) => revealLocalFile(filePath, shell));
  handleIpc("desktop.localFile.openInEditor", (_event, filePath, line, column) =>
    openLocalFileInEditor(filePath, line, column, shell),
  );
}
