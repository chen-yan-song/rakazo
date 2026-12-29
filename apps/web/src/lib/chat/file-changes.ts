import type { ThreadMessage } from "@rakazo/contracts";
import { parseUnifiedDiff } from "../pages/unified-diff";

export type FileChangeItem = {
  path: string;
  additions: number;
  deletions: number;
  diff: string;
};

/** 拆分文件路径为文件名、目录前缀与扩展名。 */
export function splitFilePath(rawPath: string): {
  fileName: string;
  dirPath: string;
  ext: string;
} {
  const normalized = rawPath.replace(/\\/g, "/");
  const slashIndex = normalized.lastIndexOf("/");
  const fileName = slashIndex >= 0 ? normalized.slice(slashIndex + 1) : normalized;
  const dirPath = slashIndex >= 0 ? normalized.slice(0, slashIndex) : "";
  const dotIndex = fileName.lastIndexOf(".");
  const ext = dotIndex > 0 ? fileName.slice(dotIndex + 1).toLowerCase() : "";
  return { fileName, dirPath, ext };
}

/** 汇总变更文件列表的总新增/删除行数。 */
export function sumFileChanges(files: readonly FileChangeItem[]): {
  additions: number;
  deletions: number;
} {
  let additions = 0;
  let deletions = 0;
  for (const file of files) {
    additions += file.additions;
    deletions += file.deletions;
  }
  return { additions, deletions };
}

/** 将单个或多个 unified diff 块切分为按文件索引的 patch 字符串。 */
function splitPatchByFile(text: string): FileChangeItem[] {
  const parsed = parseUnifiedDiff(text);
  if (!parsed) return [];
  const normalized = text.replace(/\r\n/g, "\n");
  const sections = normalized.split(/(?=^diff --git )/m).filter((part) => part.trim().length > 0);
  if (sections.length === parsed.length && parsed.every((_, idx) => sections[idx])) {
    return parsed.map((file, idx) => ({
      path: file.path,
      additions: file.additions,
      deletions: file.deletions,
      diff: sections[idx]!.trimEnd(),
    }));
  }
  return parsed.map((file) => ({
    path: file.path,
    additions: file.additions,
    deletions: file.deletions,
    diff: [
      `--- a/${file.path}`,
      `+++ b/${file.path}`,
      ...file.lines.map((line) =>
        line.kind === "added"
          ? `+${line.text}`
          : line.kind === "removed"
            ? `-${line.text}`
            : line.kind === "context"
              ? ` ${line.text}`
              : line.text,
      ),
    ].join("\n"),
  }));
}

const FENCED_DIFF_RE = /```(?:diff|patch)?\s*\n([\s\S]*?)```/gi;
const IGNORED_LOCKFILE_RE =
  /(?:^|\/)(?:package[-.]lock\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?)$/i;
const IGNORED_NON_CODE_PATH_RE =
  /(?:^|\/)(?:shared|bots|grok-history|需求归档|\.rakazo-dev-branches|node_modules)(?:\/|$)/i;

/** 过滤 lockfile 与 Bot 资料库目录，避免在变更卡片与审查面板里出现非代码噪声文件。 */
function isReviewableFile(file: FileChangeItem): boolean {
  const normalized = file.path.replace(/\\/g, "/");
  return !IGNORED_LOCKFILE_RE.test(normalized) && !IGNORED_NON_CODE_PATH_RE.test(normalized);
}

/**
 * 从单条消息中提取文件变更汇总：
 * 1. 优先使用后端真实捕获的 `file_changes` 块；
 * 2. 若消息中没有该块，则尝试从正文代码块里识别标准 `diff --git` / unified diff。
 */
export function extractMessageFileChanges(
  message: Pick<ThreadMessage, "blocks">,
): FileChangeItem[] {
  const explicit: FileChangeItem[] = [];
  for (const block of message.blocks) {
    if (block.kind === "file_changes" && block.files.length > 0) {
      explicit.push(...block.files);
    }
  }
  if (explicit.length > 0) return explicit.filter(isReviewableFile);

  const fromText: FileChangeItem[] = [];
  for (const block of message.blocks) {
    if (block.kind !== "text" && block.kind !== "progress") continue;
    FENCED_DIFF_RE.lastIndex = 0;
    let match = FENCED_DIFF_RE.exec(block.text);
    while (match !== null) {
      const body = match[1];
      if (body && (body.includes("diff --git ") || (body.includes("--- ") && body.includes("+++ ")))) {
        fromText.push(...splitPatchByFile(body));
      }
      match = FENCED_DIFF_RE.exec(block.text);
    }
  }
  return fromText.filter(isReviewableFile);
}

/** 收集整个对话中所有带文件变更的消息条目（最新的在后）。 */
export function collectThreadFileChanges(
  messages: readonly Pick<ThreadMessage, "id" | "blocks" | "createdAt">[],
): Array<{ messageId: string; createdAt: string; files: FileChangeItem[] }> {
  const turns: Array<{ messageId: string; createdAt: string; files: FileChangeItem[] }> = [];
  for (const message of messages) {
    const files = extractMessageFileChanges(message);
    if (files.length > 0) {
      turns.push({ messageId: message.id, createdAt: message.createdAt, files });
    }
  }
  return turns;
}

const ABS_PROJECT_PATH_RE = /\/Documents\/pro\/[^\s`"')\]}>,，。；;]+/g;
const KNOWN_REPO_NAME_RE =
  /\b(?:hobbit|falcon|rakazo|international|dinoreadingclub|dinoai)[-_][a-z0-9][a-z0-9._-]{1,60}\b/gi;
const REPO_SUFFIX_IGNORED = new Set([
  "src",
  "apps",
  "packages",
  "node_modules",
  "dist",
  "build",
]);

/**
 * 从当前 Bot（名称/指令）和对话消息中提取明确涉及的本地项目名或绝对路径。
 * 若返回空数组，说明该任务未涉及任何本地代码项目，前端直接隐藏「审查」入口。
 */
export function extractReferencedProjects(
  bot: { name?: string | null; description?: string | null; instructions?: string | null } | undefined,
  messages: readonly Pick<ThreadMessage, "blocks">[],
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
  for (const msg of messages) {
    for (const block of msg.blocks) {
      if (block.kind === "text" && block.text) sources.push(block.text);
      else if (block.kind === "steps") {
        for (const step of block.steps) {
          if (step.label) sources.push(step.label);
          if (step.note) sources.push(step.note);
        }
      }
    }
  }

  for (const text of sources) {
    ABS_PROJECT_PATH_RE.lastIndex = 0;
    let match = ABS_PROJECT_PATH_RE.exec(text);
    while (match !== null) {
      const idx = text.indexOf("/Documents/pro/", match.index);
      const prefix = idx > 0 ? text.slice(Math.max(0, idx - 40), idx) : "";
      const fullStart = prefix.lastIndexOf("/Users/");
      const candidate =
        fullStart >= 0 ? `${prefix.slice(fullStart)}${match[0]}` : match[0];
      // 截取到仓库根级别（/Documents/pro/<group>/<repo> 或 /Documents/pro/<repo>）。
      const segments = candidate.split("/Documents/pro/")[1]?.split("/").filter(Boolean) ?? [];
      if (segments.length >= 2 && segments[0] !== "cursor") {
        pushUnique(`${candidate.split("/Documents/pro/")[0]}/Documents/pro/${segments[0]}/${segments[1]}`);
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
