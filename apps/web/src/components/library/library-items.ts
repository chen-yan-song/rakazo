import type { Artifact, PageSummary } from "@rakazo/contracts";
import { artifactPreviewKind } from "@rakazo/contracts";
import { matchesArtifactQuery } from "@rakazo/core";

/** 资料库里的条目类型，筛选和分组都按它来。 */
export type LibraryKind =
  | "page"
  | "app"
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
  "app",
  "doc",
  "spreadsheet",
  "presentation",
  "image",
  "video",
  "markdown",
  "file",
];

export type LibraryItem = {
  /** 页面与文件的 id 可能重名，所以带上来源前缀。 */
  key: string;
  source: "page" | "file";
  id: string;
  name: string;
  description: string | null;
  kind: LibraryKind;
  updatedAt: string;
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

export function pageItem(page: PageSummary): LibraryItem {
  return {
    key: `page:${page.id}`,
    source: "page",
    id: page.id,
    name: page.title,
    description: null,
    kind: "page",
    updatedAt: page.updatedAt,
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
  const byDate = (a: LibraryItem, b: LibraryItem) => a.updatedAt.localeCompare(b.updatedAt);
  const compare: Record<LibrarySort, (a: LibraryItem, b: LibraryItem) => number> = {
    "date-desc": (a, b) => byDate(b, a),
    "date-asc": byDate,
    "name-asc": byName,
    "name-desc": (a, b) => byName(b, a),
    // 同类型内仍是最新的在前。
    type: (a, b) =>
      LIBRARY_KINDS.indexOf(a.kind) - LIBRARY_KINDS.indexOf(b.kind) || byDate(b, a),
  };
  return shown.sort(compare[sort]);
}
