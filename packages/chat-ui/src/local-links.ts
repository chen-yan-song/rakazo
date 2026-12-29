export type LocalFileScope = "host" | "workspace";

export type LocalFileTarget = {
  /** 规范化后的路径（保留 ~、绝对路径或工作区相对路径） */
  path: string;
  /** 文件来源：host=Mac 本机文件，workspace=Bot 容器工作区（/home/rakazo/...） */
  scope: LocalFileScope;
  line?: number;
  endLine?: number;
  column?: number;
  /** 气泡内展示的简短文件名（通用文件名会带上上级目录名以便辨认） */
  displayName: string;
};

export const LOCAL_FILE_LINK_PREFIX = "rakazo-local-file:";

// 允许直接唤起本机应用的协议集合（不含 file: / javascript: / data:）
const ALLOWED_APP_PROTOCOLS = new Set([
  "mailto:",
  "tel:",
  "cursor:",
  "vscode:",
  "vscode-insiders:",
  "obsidian:",
  "lark:",
  "feishu:",
  "dingtalk:",
  "notion:",
]);

// 宿主机绝对路径根前缀（/home/rakazo/ 单独识别为 workspace）
const HOST_ABSOLUTE_PREFIX_RE =
  /^(?:\/(?:Users|Applications|Library|Volumes|tmp|var|opt|etc|home)\/|~\/|[A-Za-z]:\\)/;

// Bot 容器工作区根目录前缀
const WORKSPACE_ROOT_PREFIX_RE = /^\/home\/rakazo(?:\/|$)/;

// 常见 Bot 工作区顶层相对目录前缀
const KNOWN_RELATIVE_DIR_PREFIX_RE = /^(?:\.\.?\/|(?:shared|bots|work|scripts|state)\/)/;

// 接口路径前缀（避免把 API 路由误判为文件）
const API_ROUTE_PREFIX_RE = /^(?:\/api\/|\/rest\/|\/v\d+\/|\/graphql\b)/i;

// 常见 CLI 命令前缀，防止反引号命令被误判为带空格的文件路径
const CLI_COMMAND_PREFIX_RE =
  /^(?:git|npm|pnpm|yarn|npx|bun|cd|ls|ll|cat|rm|cp|mv|mkdir|rmdir|touch|curl|wget|docker|docker-compose|node|python3?|pip3?|ruby|go|cargo|java|mvn|gradle|ssh|scp|rsync|grep|rg|find|sed|awk|echo|export|source|chmod|chown|open|code|cursor|orbctl|brew|sudo|tar|zip|unzip|vi|vim|nano|head|tail|less|more|ps|kill|pkill|lsof|env|which|whoami|pwd|systemctl|launchctl|osascript|ditto|codesign|xattr)\s+/i;

// 命令操作符或赋值符号（出现在路径中视为命令/代码表达式）
const COMMAND_OPERATOR_RE = /(?:&&|\|\||[|;`$=<>\r\n\0])/;

// 已知多段路径可识别的文件扩展名（含 / 时启用）
const PATH_FILE_EXTENSIONS = new Set([
  "md",
  "markdown",
  "mdx",
  "txt",
  "json",
  "jsonc",
  "json5",
  "yaml",
  "yml",
  "toml",
  "ini",
  "conf",
  "env",
  "ts",
  "tsx",
  "js",
  "jsx",
  "mjs",
  "cjs",
  "vue",
  "svelte",
  "py",
  "rb",
  "java",
  "kt",
  "swift",
  "go",
  "rs",
  "c",
  "cc",
  "cpp",
  "h",
  "hpp",
  "cs",
  "php",
  "sql",
  "css",
  "less",
  "scss",
  "sass",
  "html",
  "htm",
  "xml",
  "csv",
  "tsv",
  "log",
  "pdf",
  "png",
  "jpg",
  "jpeg",
  "gif",
  "webp",
  "bmp",
  "svg",
  "ico",
  "sh",
  "zsh",
  "bash",
  "doc",
  "docx",
  "xls",
  "xlsx",
  "ppt",
  "pptx",
  "zip",
  "tar",
  "gz",
  "diff",
  "patch",
]);

// 单段裸文件名（无 /）仅放行强文件特征扩展名，严防误伤 console.log / formData.email / foo.json 等
const STANDALONE_FILE_EXTENSIONS = new Set([
  "md",
  "markdown",
  "mdx",
  "pdf",
  "png",
  "jpg",
  "jpeg",
  "gif",
  "webp",
  "svg",
  "docx",
  "xlsx",
  "pptx",
  "html",
  "htm",
  "vue",
  "tsx",
  "jsx",
  "yaml",
  "yml",
  "toml",
  "csv",
  "zip",
]);

const KNOWN_EXTENSIONLESS_FILENAMES = new Set(["README", "Dockerfile", "Makefile", "LICENSE"]);

// 偏通用的文件名：展示时带上上级目录名以便快速辨识
const GENERIC_FILENAMES = new Set([
  "需求.md",
  "README.md",
  "readme.md",
  "SKILL.md",
  "AGENTS.md",
  "index.ts",
  "index.tsx",
  "index.js",
  "index.jsx",
  "index.vue",
  "main.ts",
  "main.js",
  "package.json",
  "config.json",
]);

// 尾部粘连的中英文标点
const TRAILING_PUNCTUATION_RE = /[，。；：、）】》」』”’！？,.;:!?'"`>]+$/;

// 匹配行号后缀：:42 / :42:7 / #L42 / #L42-L58 / #L42C7
const LINE_SUFFIX_RE = /(?:#L(\d+)(?:(?:-L?(\d+))|(?:C(\d+)))?|:(\d+)(?::(\d+))?)$/i;

/** 剥离路径/URL 尾部紧贴的中英文标点及未配对的右括号。 */
function trimTrailingPunctuation(raw: string): string {
  let value = raw.replace(TRAILING_PUNCTUATION_RE, "");
  while (value.endsWith(")")) {
    const opens = (value.match(/\(/g) ?? []).length;
    const closes = (value.match(/\)/g) ?? []).length;
    if (closes <= opens) break;
    value = value.slice(0, -1).replace(TRAILING_PUNCTUATION_RE, "");
  }
  return value;
}

/** 从路径末尾提取简短展示名；若为通用文件名则附带上级目录名。 */
export function localFileDisplayName(filePath: string): string {
  const cleaned = filePath.replace(/[\\/]+$/, "");
  if (!cleaned) return filePath;
  const parts = cleaned.split(/[\\/]/).filter(Boolean);
  const base = parts.at(-1) || cleaned;
  const parent = parts.at(-2);
  if (parent && parent !== "." && parent !== ".." && GENERIC_FILENAMES.has(base)) {
    return `${parent}/${base}`;
  }
  return base;
}

function safeDecodeUri(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function fileExtension(filePath: string): string {
  const base = filePath.split(/[\\/]/).at(-1) ?? "";
  const dotIndex = base.lastIndexOf(".");
  if (dotIndex <= 0 || dotIndex === base.length - 1) return "";
  return base.slice(dotIndex + 1).toLowerCase();
}

function fileBaseName(filePath: string): string {
  return (
    filePath
      .replace(/[\\/]+$/, "")
      .split(/[\\/]/)
      .at(-1) ?? ""
  );
}

/** 提取并剥离路径/URL 尾部的行号与列号信息。 */
function splitLineLocation(input: string): {
  base: string;
  line?: number;
  endLine?: number;
  column?: number;
} {
  const match = LINE_SUFFIX_RE.exec(input);
  if (!match) return { base: input };
  const base = input.slice(0, match.index);
  if (!base) return { base: input };

  if (match[1]) {
    return {
      base,
      line: Number(match[1]),
      endLine: match[2] ? Number(match[2]) : undefined,
      column: match[3] ? Number(match[3]) : undefined,
    };
  }
  return {
    base,
    line: Number(match[4]),
    column: match[5] ? Number(match[5]) : undefined,
  };
}

function buildTarget(
  cleanedPath: string,
  scope: LocalFileScope,
  loc: { line?: number; endLine?: number; column?: number },
): LocalFileTarget {
  return {
    path: cleanedPath,
    scope,
    ...(loc.line !== undefined && loc.line >= 1 ? { line: loc.line } : {}),
    ...(loc.endLine !== undefined && loc.endLine >= 1 ? { endLine: loc.endLine } : {}),
    ...(loc.column !== undefined && loc.column >= 1 ? { column: loc.column } : {}),
    displayName: localFileDisplayName(cleanedPath),
  };
}

export type RelativePathMode = "workspace-roots" | "explicit-link";

/** 判断相对路径是否像真实的工作区文件或目录（严防把命令/表达式或源码文件名误判为可打开文件）。 */
function isPlausibleWorkspacePath(cleanedPath: string, mode: RelativePathMode): boolean {
  if (!cleanedPath || cleanedPath.startsWith("/") || API_ROUTE_PREFIX_RE.test(cleanedPath)) {
    return false;
  }
  if (/^[a-z][a-z\d+.-]*:/i.test(cleanedPath)) return false;
  if (COMMAND_OPERATOR_RE.test(cleanedPath) || CLI_COMMAND_PREFIX_RE.test(cleanedPath)) {
    return false;
  }
  if (cleanedPath.includes("..")) {
    // 允许 ./ 或 ../ 开头，但排除含异常空白的句子
    if (!/^\.\.?\//.test(cleanedPath)) return false;
  }

  // 反引号行内代码与正文裸路径只认明确可定位的工作区根前缀或 ./ ../，避免误判源码文件名
  if (mode === "workspace-roots") {
    return KNOWN_RELATIVE_DIR_PREFIX_RE.test(cleanedPath);
  }

  const hasSlash = cleanedPath.includes("/") || cleanedPath.includes("\\");
  const base = fileBaseName(cleanedPath);
  const ext = fileExtension(cleanedPath);

  if (hasSlash) {
    if (KNOWN_RELATIVE_DIR_PREFIX_RE.test(cleanedPath)) return true;
    // 显式 Markdown 链接的多段相对路径若末尾带常见文件后缀或知名无后缀文件名也认为是文件
    if (ext && PATH_FILE_EXTENSIONS.has(ext)) return true;
    if (KNOWN_EXTENSIONLESS_FILENAMES.has(base)) return true;
    return false;
  }

  // 显式 Markdown 链接的单段文件名不能含空格，且必须命中强文件特征后缀或知名文件名
  if (/\s/.test(cleanedPath)) return false;
  if (KNOWN_EXTENSIONLESS_FILENAMES.has(base)) return true;
  return Boolean(ext && STANDALONE_FILE_EXTENSIONS.has(ext));
}

/**
 * 解析本地文件或 Bot 工作区文件路径：
 * - `file://`、`~/...`、`/Users/...`、`/Applications/...` 等标为 `scope: "host"`；
 * - `/home/rakazo/...`、相对工作区路径（如 `shared/需求资料/.../需求.md`、`./需求.md`）标为 `scope: "workspace"`。
 */
export function parseLocalFileTarget(
  raw: string,
  options?: { allowRelative?: boolean | RelativePathMode },
): LocalFileTarget | null {
  if (typeof raw !== "string") return null;
  const trimmed = trimTrailingPunctuation(raw.trim());
  if (!trimmed || COMMAND_OPERATOR_RE.test(trimmed)) return null;
  if (CLI_COMMAND_PREFIX_RE.test(trimmed)) return null;

  let candidate = trimmed;
  let forcedScope: LocalFileScope | null = null;

  if (/^file:\/\//i.test(candidate)) {
    const withoutScheme = candidate.slice("file://".length);
    const hashIndex = withoutScheme.indexOf("#");
    const rawPathPart = hashIndex >= 0 ? withoutScheme.slice(0, hashIndex) : withoutScheme;
    const hashPart = hashIndex >= 0 ? withoutScheme.slice(hashIndex) : "";
    const hostSlashIndex = rawPathPart.indexOf("/");
    if (hostSlashIndex === -1) return null;
    const host = rawPathPart.slice(0, hostSlashIndex);
    if (host && host.toLowerCase() !== "localhost") return null;
    let decodedPath = safeDecodeUri(rawPathPart.slice(hostSlashIndex));
    if (/^\/[A-Za-z]:\//.test(decodedPath)) {
      decodedPath = decodedPath.slice(1);
    }
    candidate = `${decodedPath}${hashPart}`;
    forcedScope = WORKSPACE_ROOT_PREFIX_RE.test(decodedPath) ? "workspace" : "host";
  }

  const { base, line, endLine, column } = splitLineLocation(candidate);
  const cleanedPath = trimTrailingPunctuation(base);
  if (!cleanedPath) return null;

  if (WORKSPACE_ROOT_PREFIX_RE.test(cleanedPath)) {
    const relative = cleanedPath.replace(/^\/home\/rakazo\/?/, "");
    return buildTarget(relative || "/", "workspace", { line, endLine, column });
  }

  if (forcedScope === "host" || HOST_ABSOLUTE_PREFIX_RE.test(cleanedPath)) {
    const strippedRoot = cleanedPath.replace(/^(?:~\/|\/|[A-Za-z]:\\)/, "");
    if (!strippedRoot) return null;
    return buildTarget(cleanedPath, forcedScope ?? "host", { line, endLine, column });
  }

  const relativeMode: RelativePathMode | null =
    options?.allowRelative === true
      ? "explicit-link"
      : options?.allowRelative
        ? options.allowRelative
        : null;
  if (relativeMode && isPlausibleWorkspacePath(cleanedPath, relativeMode)) {
    return buildTarget(cleanedPath, "workspace", { line, endLine, column });
  }

  return null;
}

/** 将本地/工作区文件目标编码为内部安全链接协议，避免被 urlTransform 丢弃。 */
export function encodeLocalFileHref(target: LocalFileTarget): string {
  const payload = {
    p: target.path,
    s: target.scope,
    ...(target.line ? { l: target.line } : {}),
    ...(target.endLine ? { e: target.endLine } : {}),
    ...(target.column ? { c: target.column } : {}),
  };
  return `${LOCAL_FILE_LINK_PREFIX}${encodeURIComponent(JSON.stringify(payload))}`;
}

/** 解码内部本地/工作区文件链接 href。 */
export function decodeLocalFileHref(href: string | undefined): LocalFileTarget | null {
  if (!href?.startsWith(LOCAL_FILE_LINK_PREFIX)) return null;
  try {
    const raw = JSON.parse(decodeURIComponent(href.slice(LOCAL_FILE_LINK_PREFIX.length))) as {
      p?: unknown;
      s?: unknown;
      l?: unknown;
      e?: unknown;
      c?: unknown;
    };
    if (typeof raw.p !== "string" || !raw.p) return null;
    const scope: LocalFileScope = raw.s === "workspace" ? "workspace" : "host";
    const line = typeof raw.l === "number" && raw.l >= 1 ? raw.l : undefined;
    const endLine = typeof raw.e === "number" && raw.e >= 1 ? raw.e : undefined;
    const column = typeof raw.c === "number" && raw.c >= 1 ? raw.c : undefined;
    return buildTarget(raw.p, scope, { line, endLine, column });
  } catch {
    return null;
  }
}

export type InlineCodeTarget =
  | { kind: "url"; href: string }
  | { kind: "localFile"; target: LocalFileTarget };

/** 识别行内反引号代码是否为单个网页链接、本机路径或 Bot 工作区相对路径（允许路径中含空格）。 */
export function parseInlineCodeTarget(source: string): InlineCodeTarget | null {
  const trimmed = source.trim();
  if (!trimmed || /[\r\n\0]/.test(trimmed)) return null;

  if (/^https?:\/\//i.test(trimmed) && !/\s/.test(trimmed)) {
    try {
      const parsed = new URL(trimmed);
      if (parsed.protocol === "http:" || parsed.protocol === "https:") {
        return { kind: "url", href: parsed.href };
      }
    } catch {
      return null;
    }
  }

  const localTarget = parseLocalFileTarget(trimmed, { allowRelative: "workspace-roots" });
  if (localTarget) return { kind: "localFile", target: localTarget };
  return null;
}

/** 将工作区相对路径（如 `./a/b.md`、`../README.md`）基于当前文档所在目录解析为规范路径。 */
export function resolveWorkspaceRelativePath(
  baseDir: string | undefined,
  targetPath: string,
): string {
  const cleaned = targetPath.trim().replace(/\\/g, "/");
  if (WORKSPACE_ROOT_PREFIX_RE.test(cleaned)) {
    return cleaned.replace(/^\/home\/rakazo\/?/, "") || "/";
  }
  const hasExplicitRelative = cleaned.startsWith("./") || cleaned.startsWith("../");
  const isWorkspaceTopLevel = /^(?:shared|bots|work)(?:\/|$)/.test(cleaned);
  const rawJoined =
    !hasExplicitRelative && isWorkspaceTopLevel
      ? cleaned
      : baseDir && baseDir !== "/"
        ? `${baseDir.replace(/\\/g, "/").replace(/\/+$/, "")}/${cleaned}`
        : cleaned;
  const parts: string[] = [];
  for (const segment of rawJoined.split("/")) {
    if (!segment || segment === ".") continue;
    if (segment === "..") {
      if (parts.length > 0) parts.pop();
      continue;
    }
    parts.push(segment);
  }
  return parts.join("/") || "/";
}

/**
 * 解析 Markdown 链接 `href` 是否指向本地或工作区文件：
 * 支持内部编码协议、`file://` 以及相对文件链接（如 `./4222-%20xxx/需求.md`、`../README.md`）。
 */
export function parseMarkdownFileHref(href: string | undefined): LocalFileTarget | null {
  if (!href) return null;
  const encoded = decodeLocalFileHref(href);
  if (encoded) return encoded;
  if (/^file:\/\//i.test(href)) return parseLocalFileTarget(href);
  const trimmed = href.trim();
  if (!trimmed || trimmed.startsWith("/") || trimmed.startsWith("#") || trimmed.startsWith("?")) {
    return null;
  }
  // 排除带 URL 协议的链接（如 http:/https:/mailto:/page:/javascript:）
  if (/^[a-z][a-z\d+.-]*:/i.test(trimmed)) return null;
  const decoded = safeDecodeUri(trimmed);
  return parseLocalFileTarget(decoded, { allowRelative: "explicit-link" });
}

/** 判断 URL 是否属于允许直接唤起的本机应用协议。 */
export function isAllowedAppProtocolUrl(url: string): boolean {
  try {
    const parsed = new URL(url.trim());
    return ALLOWED_APP_PROTOCOLS.has(parsed.protocol);
  } catch {
    return false;
  }
}

/** 判断外链是否存在明显钓鱼/伪装特征（如 @ 认证字段伪装域名或 Punycode 混淆域名）。 */
export function isSuspiciousExternalUrl(url: string): boolean {
  try {
    const parsed = new URL(url.trim());
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") return false;
    if (parsed.username || parsed.password) return true;
    if (parsed.hostname.toLowerCase().includes("xn--")) return true;
    return false;
  } catch {
    return false;
  }
}

type MdastNode = {
  type: string;
  value?: string;
  url?: string;
  children?: MdastNode[];
};

const SKIP_LINK_PARSE_PARENTS = new Set([
  "link",
  "linkReference",
  "image",
  "imageReference",
  "definition",
  "code",
  "inlineCode",
  "html",
  "math",
  "inlineMath",
]);

// 匹配正文中的显式 URL、file://、本地绝对路径或知名 Bot 工作区相对路径
const INLINE_TOKEN_RE =
  /(?:https?:\/\/|file:\/\/)[^\s<>，。；：、）】》」』”’！？]+|(?<![A-Za-z0-9_:/\\])(?:\/(?:Users|home|tmp|var|opt|etc|Library|Applications|Volumes)\/|~\/|[A-Za-z]:\\|(?:shared|bots|work)\/)[^\s<>，。；：、）】》」』”’！？]+/gi;

function splitTextIntoNodes(text: string): MdastNode[] | null {
  INLINE_TOKEN_RE.lastIndex = 0;
  const result: MdastNode[] = [];
  let cursor = 0;
  let changed = false;

  for (let match = INLINE_TOKEN_RE.exec(text); match !== null; match = INLINE_TOKEN_RE.exec(text)) {
    const start = match.index;
    const rawMatched = match[0];
    const trimmed = trimTrailingPunctuation(rawMatched);
    if (!trimmed) continue;

    let linkUrl: string | null = null;
    if (/^https?:\/\//i.test(trimmed)) {
      try {
        const parsed = new URL(trimmed);
        if (parsed.protocol === "http:" || parsed.protocol === "https:") {
          linkUrl = trimmed;
        }
      } catch {
        linkUrl = null;
      }
    } else {
      const localTarget = parseLocalFileTarget(trimmed, { allowRelative: true });
      if (localTarget) linkUrl = encodeLocalFileHref(localTarget);
    }

    if (!linkUrl) continue;
    changed = true;
    if (start > cursor) {
      result.push({ type: "text", value: text.slice(cursor, start) });
    }
    result.push({
      type: "link",
      url: linkUrl,
      children: [{ type: "text", value: trimmed }],
    });
    cursor = start + trimmed.length;
  }

  if (!changed) return null;
  if (cursor < text.length) {
    result.push({ type: "text", value: text.slice(cursor) });
  }
  return result;
}

/**
 * Remark 插件：将紧贴中文标点的裸 URL 以及正文中的本地/工作区文件路径转为可点击链接节点。
 */
export function remarkLocalFileAndUrlLinks() {
  return (tree: MdastNode) => {
    const walk = (node: MdastNode) => {
      if (!node.children || SKIP_LINK_PARSE_PARENTS.has(node.type)) return;
      const nextChildren: MdastNode[] = [];
      let mutated = false;
      for (const child of node.children) {
        if (child.type === "text" && typeof child.value === "string") {
          const replacement = splitTextIntoNodes(child.value);
          if (replacement) {
            nextChildren.push(...replacement);
            mutated = true;
            continue;
          }
        } else {
          walk(child);
        }
        nextChildren.push(child);
      }
      if (mutated) node.children = nextChildren;
    };
    walk(tree);
  };
}
