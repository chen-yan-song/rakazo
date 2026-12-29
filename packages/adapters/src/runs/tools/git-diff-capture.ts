export type CapturedFileChange = {
  path: string;
  additions: number;
  deletions: number;
  diff: string;
};

const MAX_GIT_DIFF_FILES = 20;
const MAX_TOTAL_DIFF_CHARS = 120_000;
const MAX_SINGLE_DIFF_CHARS = 40_000;
const MAX_REPO_CANDIDATES = 3;

const IGNORED_LOCKFILE_RE =
  /(?:^|\/)(?:package[-.]lock\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?)$/i;

/** 黑名单：Bot 资料库、工作区沉淀目录及依赖目录，绝不作为代码改动采集。 */
const IGNORED_NON_CODE_PATH_RE =
  /(?:^|\/)(?:shared|bots|grok-history|需求归档|\.rakazo-dev-branches|node_modules)(?:\/|$)/i;

const ABS_PROJECT_PATH_RE = /\/Documents\/pro\/[^\s`"')\]}>,，。；;]+/g;
const KNOWN_REPO_NAME_RE =
  /\b(?:hobbit|falcon|rakazo|international|dinoreadingclub|dinoai)[-_][a-z0-9][a-z0-9._-]{1,60}\b/gi;
const REPO_SUFFIX_IGNORED = new Set(["src", "apps", "packages", "node_modules", "dist", "build"]);

/** 判断路径是否命中非代码文件/资料库黑名单（lockfile、shared/、bots/ 等）。 */
export function isIgnoredDiffPath(filePath: string): boolean {
  const normalized = filePath.replace(/\\/g, "/");
  return IGNORED_LOCKFILE_RE.test(normalized) || IGNORED_NON_CODE_PATH_RE.test(normalized);
}

/**
 * 从 Bot 配置（名称/简介/指令）及当前任务文本中提取白名单代码项目名或仓库路径。
 * 若返回空数组，说明该 Bot 未绑定或未涉及任何代码项目，后续不采集 git diff。
 */
export function extractBotAllowedProjects(
  bot?: { name?: string | null; description?: string | null; instructions?: string | null } | null,
  extraTexts: readonly (string | null | undefined)[] = [],
): string[] {
  const found: string[] = [];
  const pushUnique = (raw: string) => {
    const cleaned = raw.trim().replace(/[).,;:，。；：]+$/, "");
    if (!cleaned || REPO_SUFFIX_IGNORED.has(cleaned.toLowerCase())) return;
    if (!found.some((item) => item.toLowerCase() === cleaned.toLowerCase())) {
      found.push(cleaned);
    }
  };

  const sources: string[] = [];
  if (bot?.name) sources.push(bot.name);
  if (bot?.description) sources.push(bot.description);
  if (bot?.instructions) sources.push(bot.instructions);
  for (const text of extraTexts) {
    if (text) sources.push(text);
  }

  for (const text of sources) {
    ABS_PROJECT_PATH_RE.lastIndex = 0;
    let match = ABS_PROJECT_PATH_RE.exec(text);
    while (match !== null) {
      const idx = text.indexOf("/Documents/pro/", match.index);
      const prefix = idx > 0 ? text.slice(Math.max(0, idx - 40), idx) : "";
      const fullStart = prefix.lastIndexOf("/Users/");
      const candidate = fullStart >= 0 ? `${prefix.slice(fullStart)}${match[0]}` : match[0];
      const segments = candidate.split("/Documents/pro/")[1]?.split("/").filter(Boolean) ?? [];
      if (segments.length >= 2 && segments[0] !== "cursor") {
        pushUnique(
          `${candidate.split("/Documents/pro/")[0]}/Documents/pro/${segments[0]}/${segments[1]}`,
        );
      } else if (segments.length >= 1) {
        pushUnique(segments[0]!);
      }
      match = ABS_PROJECT_PATH_RE.exec(text);
    }

    KNOWN_REPO_NAME_RE.lastIndex = 0;
    let repoMatch = KNOWN_REPO_NAME_RE.exec(text);
    while (repoMatch !== null) {
      pushUnique(repoMatch[0]);
      repoMatch = KNOWN_REPO_NAME_RE.exec(text);
    }
  }

  return found.slice(0, 12);
}

/**
 * 结合黑名单与白名单过滤候选仓库目录：
 * 1. 先剔除处于资料库/依赖黑名单下的目录；
 * 2. 白名单为空时直接返回 `[]`（该 Bot 不涉及代码项目，不采集）；
 * 3. 白名单非空时，仅保留路径段或完整路径匹配白名单项目的目录。
 */
export function filterRepoCandidatesByAllowlist(
  candidates: readonly string[],
  allowedProjects: readonly string[],
): string[] {
  if (allowedProjects.length === 0) return [];
  const normalizedAllowed = allowedProjects
    .map((item) => item.replace(/\\/g, "/").replace(/\/+$/, "").toLowerCase())
    .filter(Boolean);
  if (normalizedAllowed.length === 0) return [];

  return candidates.filter((dir) => {
    const normDir = dir.replace(/\\/g, "/").replace(/\/+$/, "");
    if (!normDir || isIgnoredDiffPath(normDir)) return false;
    const lowerDir = normDir.toLowerCase();
    const segments = lowerDir.split("/").filter(Boolean);

    return normalizedAllowed.some((proj) => {
      if (proj.includes("/")) {
        return lowerDir === proj || lowerDir.startsWith(`${proj}/`) || lowerDir.endsWith(proj);
      }
      return segments.includes(proj);
    });
  });
}

/** 判断命令是否几乎确定是只读查询，避免每次执行 `ls` / `df` / `cat` 都额外探测 git diff。 */
export function commandMightModifyFiles(command: string): boolean {
  const trimmed = command.trim();
  if (!trimmed) return false;
  // 包含重定向写入、管道编辑、常见修改命令或删除/移动/脚本执行时才探测 git diff。
  if (/(?:>>?|<<|\btee\b|\bsed\s+-i|\bperl\s+-i|\brm\b|\bmv\b|\bcp\b|\bgit\s+(?:checkout|restore|apply|cherry-pick|merge|rebase|reset|rm|mv|stash\s+pop)|node\b|python\d*\b|npm\b|pnpm\b|yarn\b|bun\b|patch\b|eslint\s+--fix|prettier\s+--write|cat\s*>)/i.test(trimmed)) {
    return true;
  }
  return false;
}

/** 从 shell 命令里提取可能的仓库目录候选（例如 `cd /path/to/repo` 或 `git -C /path`），连同 cwd 去重返回。 */
export function extractGitRepoCandidates(command: string, fallbackCwd?: string): string[] {
  const found: string[] = [];
  const pushUnique = (raw: string | undefined) => {
    const cleaned = raw?.trim().replace(/^["']|["']$/g, "");
    if (!cleaned || found.includes(cleaned) || found.length >= MAX_REPO_CANDIDATES) return;
    found.push(cleaned);
  };

  const gitCRe = /\bgit\s+-C\s+(?:"([^"]+)"|'([^']+)'|([^\s;&|]+))/g;
  let match = gitCRe.exec(command);
  while (match !== null) {
    pushUnique(match[1] ?? match[2] ?? match[3]);
    match = gitCRe.exec(command);
  }

  const cdRe = /(?:^|[;&|]\s*|\n\s*)cd\s+(?:"([^"]+)"|'([^']+)'|([^\s;&|]+))/g;
  match = cdRe.exec(command);
  while (match !== null) {
    pushUnique(match[1] ?? match[2] ?? match[3]);
    match = cdRe.exec(command);
  }

  pushUnique(fallbackCwd);
  return found;
}

function parseSectionPath(section: string): string | null {
  const firstLine = section.split("\n", 1)[0] ?? "";
  const gitHeader = /^diff --git\s+(?:"a\/([^"]+)"|a\/(.+?))\s+(?:"b\/([^"]+)"|b\/(.+))$/.exec(
    firstLine,
  );
  if (gitHeader) return gitHeader[3] ?? gitHeader[4] ?? gitHeader[1] ?? gitHeader[2] ?? null;
  const plusLine = /^\+\+\+\s+(?:b\/)?(.+)$/m.exec(section);
  if (plusLine?.[1] && plusLine[1].trim() !== "/dev/null") return plusLine[1].trim();
  const minusLine = /^---\s+(?:a\/)?(.+)$/m.exec(section);
  if (minusLine?.[1] && minusLine[1].trim() !== "/dev/null") return minusLine[1].trim();
  return null;
}

/**
 * 将 `git diff --no-color` 的输出拆分为逐文件变更记录：
 * - 精准统计新增/删除行（支持新建、修改与删除文件）；
 * - 跳过超大 lockfile 与二进制补丁，防止消息 JSONB 膨胀。
 */
export function parseGitDiffToFileChanges(diffOutput: string): CapturedFileChange[] {
  const normalized = diffOutput.replace(/\r\n/g, "\n").trim();
  if (!normalized || !normalized.includes("diff --git ")) return [];
  const sections = normalized.split(/(?=^diff --git )/m).filter((part) => part.trim().length > 0);
  const files: CapturedFileChange[] = [];
  let totalChars = 0;

  for (const rawSection of sections) {
    if (files.length >= MAX_GIT_DIFF_FILES || totalChars >= MAX_TOTAL_DIFF_CHARS) break;
    if (/^Binary files |^GIT binary patch/m.test(rawSection)) continue;
    const filePath = parseSectionPath(rawSection);
    if (!filePath) continue;
    // 统一忽略 lockfile 与 Bot 资料库目录，避免噪声干扰代码审查。
    if (isIgnoredDiffPath(filePath)) continue;

    let additions = 0;
    let deletions = 0;
    let inHunk = false;
    for (const line of rawSection.split("\n")) {
      if (line.startsWith("@@ ")) {
        inHunk = true;
        continue;
      }
      if (!inHunk) continue;
      if (line.startsWith("+") && !line.startsWith("+++ ")) additions += 1;
      else if (line.startsWith("-") && !line.startsWith("--- ")) deletions += 1;
    }
    if (additions === 0 && deletions === 0) continue;

    const trimmed = rawSection.trimEnd();
    const diff =
      trimmed.length > MAX_SINGLE_DIFF_CHARS
        ? `${trimmed.slice(0, MAX_SINGLE_DIFF_CHARS)}\n`
        : trimmed;
    files.push({ path: filePath, additions, deletions, diff });
    totalChars += diff.length;
  }

  return files;
}

/** 生成用于本机或沙箱的只读 git diff 探测命令。 */
export function buildGitDiffProbeCommand(repoDir: string, platform?: string): string {
  if (platform === "win32") {
    const escaped = repoDir.replaceAll('"', '""');
    return `git -C "${escaped}" diff --no-color HEAD 2>nul || git -C "${escaped}" diff --no-color`;
  }
  const escaped = repoDir.replaceAll("'", "'\\''");
  return `git -C '${escaped}' diff --no-color HEAD 2>/dev/null || git -C '${escaped}' diff --no-color 2>/dev/null || true`;
}
