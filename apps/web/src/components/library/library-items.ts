import type { Artifact, BotLibraryEntry, PageSummary, PageVisibility } from "@rakazo/contracts";
import { artifactPreviewKind } from "@rakazo/contracts";
import { matchesArtifactQuery } from "@rakazo/core";

/** 资料库里的条目类型，筛选和分组都按它来。 */
export type LibraryKind =
  | "page"
  | "link"
  | "reference"
  | "app"
  | "doc"
  | "doc"
  | "spreadsheet"
  | "presentation"
  | "image"
  | "video"
  | "markdown"
  | "file";

/** 分组与「按类型排序」时的先后顺序。 */
export const LIBRARY_KINDS: readonly LibraryKind[] = [
  "page",
  "link",
  "reference",
  "app",
  "doc",
  "spreadsheet",
  "presentation",
  "image",
  "video",
  "markdown",
  "file",
];

/** 条目从哪里来：bot 做的页面、bot 存下的文件，或 bot 电脑上的文件。 */
export type LibrarySource = "page" | "file" | "computer" | "entry";

export type LibraryItem = {
  /** 页面与文件的 id 可能重名，所以带上来源前缀。 */
  key: string;
  source: LibrarySource;
  id: string;
  name: string;
  description: string | null;
  kind: LibraryKind;
  /** Bot 电脑上的文件没有时间戳，排序时排在最后。 */
  updatedAt: string | null;
  /** 只有页面有可见性；文件对整个空间可见，电脑上的文件跟随电脑。 */
  visibility: PageVisibility | null;
  /** Bot 电脑上的文件才有：相对 bot 家目录的路径。 */
  path?: string;
  /** 链接条目才有。 */
  url?: string;
};

export type LibrarySort = "date-desc" | "date-asc" | "name-asc" | "name-desc" | "type";

const SPREADSHEET_TYPES = new Set([
  "text/csv",
  "text/tab-separated-values",
  "application/vnd.ms-excel",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
  "application/vnd.oasis.opendocument.spreadsheet",
]);
const PRESENTATION_TYPES = new Set([
  "application/vnd.ms-powerpoint",
  "application/vnd.openxmlformats-officedocument.presentationml.presentation",
  "application/vnd.oasis.opendocument.presentation",
]);
const DOC_TYPES = new Set([
  "application/pdf",
  "application/msword",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "application/vnd.oasis.opendocument.text",
  "application/rtf",
  "text/plain",
]);

/** 按文件的 MIME 类型归到资料库的类别。 */
export function fileKind(mimeType: string): LibraryKind {
  const type = mimeType.split(";")[0]?.trim().toLowerCase() ?? "";
  if (SPREADSHEET_TYPES.has(type)) return "spreadsheet";
  if (PRESENTATION_TYPES.has(type)) return "presentation";
  if (DOC_TYPES.has(type)) return "doc";
  if (type.startsWith("video/")) return "video";
  switch (artifactPreviewKind(type)) {
    case "html":
      return "app";
    case "markdown":
      return "markdown";
    case "image":
      return "image";
    case "video":
      return "video";
    default:
      return "file";
  }
}

/** 电脑上的文件只有路径，按扩展名归类。 */
const EXTENSION_KINDS: Record<string, LibraryKind> = {
  md: "markdown",
  markdown: "markdown",
  html: "app",
  htm: "app",
  csv: "spreadsheet",
  tsv: "spreadsheet",
  xls: "spreadsheet",
  xlsx: "spreadsheet",
  numbers: "spreadsheet",
  ppt: "presentation",
  pptx: "presentation",
  key: "presentation",
  pdf: "doc",
  doc: "doc",
  docx: "doc",
  txt: "doc",
  rtf: "doc",
  pages: "doc",
  png: "image",
  jpg: "image",
  jpeg: "image",
  gif: "image",
  webp: "image",
  svg: "image",
  heic: "image",
  mp4: "video",
  mov: "video",
  webm: "video",
  m4v: "video",
};

export function pathKind(path: string): LibraryKind {
  const name = path.split("/").pop() ?? path;
  const dot = name.lastIndexOf(".");
  if (dot <= 0 || dot === name.length - 1) return "file";
  return EXTENSION_KINDS[name.slice(dot + 1).toLowerCase()] ?? "file";
}

export function pageItem(page: PageSummary): LibraryItem {
  return {
    key: `page:${page.id}`,
    source: "page",
    id: page.id,
    name: page.title,
    description: null,
    kind: "page",
    updatedAt: page.updatedAt,
    visibility: page.visibility,
  };
}

export function fileItem(file: Artifact): LibraryItem {
  return {
    key: `file:${file.id}`,
    source: "file",
    id: file.id,
    name: file.name,
    description: file.description,
    kind: fileKind(file.mimeType),
    updatedAt: file.createdAt,
    visibility: null,
  };
}

/** 存进资料库的链接或参考资料。 */
export function entryItem(entry: BotLibraryEntry): LibraryItem {
  return {
    key: `entry:${entry.id}`,
    source: "entry",
    id: entry.id,
    name: entry.title,
    description: entry.description,
    kind: entry.kind,
    updatedAt: entry.createdAt,
    visibility: null,
    ...(entry.url ? { url: entry.url } : {}),
  };
}

export function computerItem(path: string): LibraryItem {
  return {
    key: `computer:${path}`,
    source: "computer",
    id: path,
    name: path.split("/").pop() || path,
    description: null,
    kind: pathKind(path),
    updatedAt: null,
    visibility: null,
    path,
  };
}

/** 合并、去重、筛选并排序；星标条目不在这里置顶，由界面单独分组。 */
export function libraryView(
  items: readonly LibraryItem[],
  { query, kind, sort }: { query: string; kind: LibraryKind | "all"; sort: LibrarySort },
  locale: string,
): LibraryItem[] {
  const seen = new Set<string>();
  const shown = items.filter((item) => {
    if (seen.has(item.key)) return false;
    seen.add(item.key);
    return (kind === "all" || item.kind === kind) && matchesArtifactQuery(item, query);
  });
  const byName = (a: LibraryItem, b: LibraryItem) =>
    a.name.localeCompare(b.name, locale, { numeric: true, sensitivity: "base" });
  // 没有时间戳的条目在两种按时间排序里都排在最后，而不是被当成最早的一条。
  const byDate = (a: LibraryItem, b: LibraryItem, direction: 1 | -1) => {
    if (!a.updatedAt && !b.updatedAt) return 0;
    if (!a.updatedAt) return 1;
    if (!b.updatedAt) return -1;
    return direction * a.updatedAt.localeCompare(b.updatedAt);
  };
  const compare: Record<LibrarySort, (a: LibraryItem, b: LibraryItem) => number> = {
    "date-desc": (a, b) => byDate(a, b, -1),
    "date-asc": (a, b) => byDate(a, b, 1),
    "name-asc": byName,
    "name-desc": (a, b) => byName(b, a),
    // 同类型内仍是最新的在前。
    type: (a, b) =>
      LIBRARY_KINDS.indexOf(a.kind) - LIBRARY_KINDS.indexOf(b.kind) || byDate(a, b, -1),
  };
  return shown.sort(compare[sort]);
}
