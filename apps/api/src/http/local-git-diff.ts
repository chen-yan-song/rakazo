import { execFile } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { getLogger } from "@rakazo/logging";
import type { Hono } from "hono";
import { parseGitDiffToFileChanges } from "../../../../packages/adapters/src/runs/tools/git-diff-capture.js";

const execFileAsync = promisify(execFile);

const SKIP_DIRS = new Set([
  "node_modules",
  ".git",
  ".rakazo-dev-branches",
  "dist",
  "build",
  "out",
  ".next",
  ".nuxt",
  "data",
  "tmp",
  "coverage",
]);

const MAX_PROJECTS = 12;
const MAX_FILES_PER_REPO = 20;
const DIFF_CONCURRENCY = 6;
const SAFE_PROJECT_NAME_RE = /^[a-zA-Z0-9][a-zA-Z0-9._-]{1,80}$/;
const SAFE_BRANCH_NAME_RE = /^[a-zA-Z0-9][a-zA-Z0-9._/-]{0,120}$/;
const NO_UPSTREAM_RE = /no upstream branch|没有对应的上游分支/i;
const IGNORED_LOCKFILE_RE =
  /(?:^|\/)(?:package[-.]lock\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?)$/i;

export type LocalGitRepoChanges = {
  name: string;
  path: string;
  branch: string;
  /** 当前绑定的上游分支（如 origin/main）；未绑定时为 null。 */
  upstream: string | null;
  /** 本地领先远端跟踪分支的提交数；无 upstream 或查询失败时为 null。 */
  ahead: number | null;
  /** 仅在 upstream 为 null 时返回的候选远端分支列表（不含 origin/ 前缀，最近匹配的排最前）。 */
  remoteBranches?: string[];
  files: Array<{ path: string; additions: number; deletions: number; diff: string }>;
};

function isInsideRoot(target: string, root: string): boolean {
  const rel = path.relative(root, target);
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

function isGitRepoDir(dirPath: string): boolean {
  try {
    return existsSync(path.join(dirPath, ".git"));
  } catch {
    return false;
  }
}

/** 仅针对明确传入的项目名或绝对路径做精确匹配（不扫描无关仓库，耗时 < 5ms）。 */
function resolveTargetRepos(scanRoot: string, projects: readonly string[]): string[] {
  const resolved = new Set<string>();
  let topDirs: string[] | null = null;
  const getTopDirs = () => {
    if (topDirs !== null) return topDirs;
    try {
      topDirs = readdirSync(scanRoot, { withFileTypes: true })
        .filter(
          (entry) =>
            entry.isDirectory() && !SKIP_DIRS.has(entry.name) && !entry.name.startsWith("."),
        )
        .map((entry) => entry.name);
    } catch {
      topDirs = [];
    }
    return topDirs;
  };

  for (const raw of projects) {
    if (resolved.size >= MAX_PROJECTS) break;
    const item = raw.trim();
    if (!item) continue;
    if (path.isAbsolute(item)) {
      const normalized = path.resolve(item);
      if (isInsideRoot(normalized, scanRoot) && isGitRepoDir(normalized)) {
        resolved.add(normalized);
      }
      continue;
    }
    if (!SAFE_PROJECT_NAME_RE.test(item)) continue;
    const direct = path.join(scanRoot, item);
    if (isGitRepoDir(direct)) {
      resolved.add(direct);
      continue;
    }
    for (const group of getTopDirs()) {
      const nested = path.join(scanRoot, group, item);
      if (isGitRepoDir(nested)) {
        resolved.add(nested);
        break;
      }
    }
  }
  return [...resolved];
}

/** 直接读取 `.git/HEAD` 解析分支名，省去额外的 `git rev-parse` 子进程。 */
function readBranchFast(repoPath: string): string {
  try {
    const dotGit = path.join(repoPath, ".git");
    const stat = statSync(dotGit);
    const gitDir = stat.isDirectory()
      ? dotGit
      : path.resolve(
          repoPath,
          readFileSync(dotGit, "utf8")
            .replace(/^gitdir:\s*/i, "")
            .trim(),
        );
    const head = readFileSync(path.join(gitDir, "HEAD"), "utf8").trim();
    if (head.startsWith("ref: refs/heads/")) return head.slice("ref: refs/heads/".length);
    if (head.startsWith("ref: ")) return head.slice("ref: ".length);
    return head.slice(0, 7) || "HEAD";
  } catch {
    return "HEAD";
  }
}

function normalizeTargetBranch(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const cleaned = raw.trim().replace(/^refs\/heads\//, "").replace(/^origin\//, "");
  if (!cleaned || cleaned.includes("..") || cleaned.includes("//") || cleaned.endsWith("/")) {
    return null;
  }
  return SAFE_BRANCH_NAME_RE.test(cleaned) ? cleaned : null;
}

/** 仅在未绑定 upstream 时读取远端候选分支，优先把指向当前/上一提交的分支放最前。 */
async function readRemoteBranches(repoPath: string): Promise<string[]> {
  const ordered: string[] = [];
  const seen = new Set<string>();
  const addRef = (line: string) => {
    const trimmed = line.trim();
    if (!trimmed || trimmed === "origin" || trimmed === "origin/HEAD") return;
    const short = trimmed.replace(/^origin\//, "");
    if (!short || short === "HEAD" || seen.has(short)) return;
    seen.add(short);
    ordered.push(short);
  };
  try {
    const { stdout: near } = await execFileAsync(
      "git",
      ["-C", repoPath, "for-each-ref", "--format=%(refname:short)", "--points-at", "HEAD~1", "refs/remotes/origin"],
      { timeout: 2_000, maxBuffer: 64 * 1024 },
    );
    for (const line of near.split("\n")) addRef(line);
  } catch {
    /* HEAD~1 可能不存在，忽略 */
  }
  try {
    const { stdout: recent } = await execFileAsync(
      "git",
      [
        "-C",
        repoPath,
        "for-each-ref",
        "--sort=-committerdate",
        "--count=30",
        "--format=%(refname:short)",
        "refs/remotes/origin",
      ],
      { timeout: 2_000, maxBuffer: 128 * 1024 },
    );
    for (const line of recent.split("\n")) addRef(line);
  } catch {
    /* 无远端分支时返回空列表 */
  }
  return ordered;
}

/** 查询当前分支的上游跟踪名与领先提交数；未绑定 upstream 时返回 upstream: null 与候选远端分支。 */
async function readUpstreamInfo(repoPath: string): Promise<{
  upstream: string | null;
  ahead: number | null;
  remoteBranches?: string[];
}> {
  try {
    const { stdout: upstreamOut } = await execFileAsync(
      "git",
      ["-C", repoPath, "rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"],
      { timeout: 2_000, maxBuffer: 64 * 1024 },
    );
    const upstream = upstreamOut.trim() || null;
    if (!upstream) {
      return { upstream: null, ahead: null, remoteBranches: await readRemoteBranches(repoPath) };
    }
    const { stdout: countOut } = await execFileAsync(
      "git",
      ["-C", repoPath, "rev-list", "--count", "@{u}..HEAD"],
      { timeout: 2_000, maxBuffer: 64 * 1024 },
    );
    const parsed = Number.parseInt(countOut.trim(), 10);
    return { upstream, ahead: Number.isFinite(parsed) ? parsed : null };
  } catch {
    return { upstream: null, ahead: null, remoteBranches: await readRemoteBranches(repoPath) };
  }
}

async function runSafePush(
  repoPath: string,
  targetBranch: string | null,
): Promise<
  | { ok: true; output: string; upstream?: string }
  | { ok: false; error: string; needsUpstream?: boolean; branch?: string; remoteBranches?: string[] }
> {
  const localBranch = readBranchFast(repoPath);
  const args = targetBranch
    ? [
        "-C",
        repoPath,
        "push",
        "--set-upstream",
        "origin",
        `${localBranch}:refs/heads/${targetBranch}`,
      ]
    : ["-C", repoPath, "push"];
  try {
    const { stdout, stderr } = await execFileAsync("git", args, { timeout: 60_000 });
    return {
      ok: true,
      output: (stdout || stderr || "").trim(),
      ...(targetBranch ? { upstream: `origin/${targetBranch}` } : {}),
    };
  } catch (error) {
    const detail =
      error && typeof error === "object" && "stderr" in error
        ? String((error as { stderr?: unknown }).stderr || "").trim()
        : "";
    const message = detail || (error instanceof Error ? error.message : "推送失败");
    if (!targetBranch && NO_UPSTREAM_RE.test(message)) {
      return {
        ok: false,
        error: message,
        needsUpstream: true,
        branch: localBranch,
        remoteBranches: await readRemoteBranches(repoPath),
      };
    }
    return { ok: false, error: message };
  }
}

/**
 * 两步实时读取单仓库未提交 Diff（零缓存、防止大仓库爆 maxBuffer）：
 * 1. 并行执行 `git diff --name-only` 与上游跟踪信息读取；
 * 2. 若有改动，过滤 lockfile 后最多取前 20 个文件精确执行 `git diff -- <files...>`。
 */
async function readRepoChanges(repoPath: string): Promise<{
  repo: LocalGitRepoChanges | null;
  ms: number;
}> {
  const started = Date.now();
  const branch = readBranchFast(repoPath);
  const name = path.basename(repoPath);
  try {
    const [{ stdout: namesOut }, upstreamInfo] = await Promise.all([
      execFileAsync(
        "git",
        [
          "-C",
          repoPath,
          "diff",
          "--name-only",
          "--no-ext-diff",
          "--no-textconv",
          "--ignore-submodules=dirty",
          "--diff-filter=ACDMR",
          "HEAD",
        ],
        { timeout: 3_000, maxBuffer: 512 * 1024 },
      ),
      readUpstreamInfo(repoPath),
    ]);
    const changedNames = namesOut
      .split("\n")
      .map((line) => line.trim())
      .filter((line) => line.length > 0 && !IGNORED_LOCKFILE_RE.test(line))
      .slice(0, MAX_FILES_PER_REPO);
    if (changedNames.length === 0) {
      return { repo: null, ms: Date.now() - started };
    }
    const { stdout: diffOut } = await execFileAsync(
      "git",
      [
        "-C",
        repoPath,
        "diff",
        "--no-color",
        "--no-ext-diff",
        "--no-textconv",
        "--ignore-submodules=dirty",
        "HEAD",
        "--",
        ...changedNames,
      ],
      { timeout: 3_000, maxBuffer: 2 * 1024 * 1024 },
    );
    const files = parseGitDiffToFileChanges(diffOut);
    if (files.length === 0) {
      return { repo: null, ms: Date.now() - started };
    }
    return {
      repo: {
        name,
        path: repoPath,
        branch,
        upstream: upstreamInfo.upstream,
        ahead: upstreamInfo.ahead,
        ...(upstreamInfo.remoteBranches ? { remoteBranches: upstreamInfo.remoteBranches } : {}),
        files,
      },
      ms: Date.now() - started,
    };
  } catch {
    return { repo: null, ms: Date.now() - started };
  }
}

async function mapWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  worker: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let cursor = 0;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (cursor < items.length) {
      const idx = cursor;
      cursor += 1;
      results[idx] = await worker(items[idx]!);
    }
  });
  await Promise.all(runners);
  return results;
}

/**
 * 挂载只读本机 Git 变更接口 `POST /api/local-git-diff`（零缓存、零全盘扫描）：
 * 严格只查询当前 Bot / 任务明确涉及的 `projects` 仓库列表；为空直接返回 `[]`。
 */
export function mountLocalGitDiffRoute(
  app: Hono,
  sessionActor: (request: Request) => Promise<unknown>,
) {
  app.post("/api/local-git-diff", async (c) => {
    const t0 = Date.now();
    const actor = await sessionActor(c.req.raw);
    const authMs = Date.now() - t0;
    if (!actor) return c.json({ error: "Unauthorized" }, 401);

    let projects: string[] = [];
    try {
      const body = (await c.req.json()) as { projects?: unknown };
      if (Array.isArray(body?.projects)) {
        projects = body.projects
          .filter((item): item is string => typeof item === "string" && item.trim().length > 0)
          .slice(0, MAX_PROJECTS);
      }
    } catch {
      /* 允许空请求体 */
    }

    if (projects.length === 0) {
      return c.json({ repos: [] satisfies LocalGitRepoChanges[] });
    }

    const scanRoot = path.join(homedir(), "Documents", "pro");
    if (!existsSync(scanRoot) || !statSync(scanRoot).isDirectory()) {
      return c.json({ repos: [] satisfies LocalGitRepoChanges[] });
    }

    const tResolve = Date.now();
    const targetPaths = resolveTargetRepos(scanRoot, projects);
    const resolveMs = Date.now() - tResolve;
    if (targetPaths.length === 0) {
      return c.json({ repos: [] satisfies LocalGitRepoChanges[] });
    }

    const settled = await mapWithConcurrency(targetPaths, DIFF_CONCURRENCY, readRepoChanges);
    const repos = settled
      .map((item) => item.repo)
      .filter((item): item is LocalGitRepoChanges => item !== null)
      .sort((a, b) => {
        const score = (repo: LocalGitRepoChanges) =>
          repo.files.length > 0 ? 0 : (repo.ahead ?? 0) > 0 ? 1 : 2;
        return score(a) - score(b) || a.name.localeCompare(b.name);
      });
    getLogger().info("local_git_diff.timing", {
      authMs,
      resolveMs,
      totalMs: Date.now() - t0,
      projects,
      repos: targetPaths.map((repoPath, index) => ({
        name: path.basename(repoPath),
        ms: settled[index]?.ms ?? 0,
      })),
    });
    return c.json({ repos });
  });

  // 一键提交接口：仅暂存并提交当前审查面板列出的非 lockfile 文件，可选提交后直接推送到远端（绝不强推、不跳过 hooks）。
  app.post("/api/local-git-commit", async (c) => {
    const actor = await sessionActor(c.req.raw);
    if (!actor) return c.json({ error: "请先登录" }, 401);

    let repoPath = "";
    let message = "";
    let files: string[] = [];
    let push = false;
    let targetBranch: string | null = null;
    try {
      const body = (await c.req.json()) as {
        repoPath?: unknown;
        message?: unknown;
        files?: unknown;
        push?: unknown;
        targetBranch?: unknown;
      };
      if (typeof body?.repoPath === "string") repoPath = body.repoPath.trim();
      if (typeof body?.message === "string") message = body.message.trim();
      if (Array.isArray(body?.files)) {
        files = body.files
          .filter(
            (item): item is string =>
              typeof item === "string" &&
              item.trim().length > 0 &&
              !IGNORED_LOCKFILE_RE.test(item.trim()),
          )
          .slice(0, MAX_FILES_PER_REPO);
      }
      push = body?.push === true;
      if (body?.targetBranch !== undefined && body?.targetBranch !== null && body?.targetBranch !== "") {
        targetBranch = normalizeTargetBranch(body.targetBranch);
        if (!targetBranch) return c.json({ error: "目标远端分支名格式无效" }, 400);
      }
    } catch {
      return c.json({ error: "请求体格式无效" }, 400);
    }

    if (!repoPath || !path.isAbsolute(repoPath)) {
      return c.json({ error: "仓库路径无效" }, 400);
    }
    if (!message) {
      return c.json({ error: "请填写提交说明" }, 400);
    }
    if (files.length === 0) {
      return c.json({ error: "没有可提交的文件（lockfile 已自动忽略）" }, 400);
    }

    const scanRoot = path.join(homedir(), "Documents", "pro");
    const normalizedRepo = path.resolve(repoPath);
    if (!isInsideRoot(normalizedRepo, scanRoot) || !isGitRepoDir(normalizedRepo)) {
      return c.json({ error: "目标目录不是允许提交的 Git 仓库" }, 403);
    }

    const safeFiles: string[] = [];
    for (const file of files) {
      const resolvedFile = path.resolve(normalizedRepo, file);
      if (!isInsideRoot(resolvedFile, normalizedRepo)) {
        return c.json({ error: `非法文件路径：${file}` }, 400);
      }
      safeFiles.push(file);
    }

    let hash = "";
    try {
      await execFileAsync("git", ["-C", normalizedRepo, "add", "-A", "--", ...safeFiles], {
        timeout: 10_000,
      });
      await execFileAsync("git", ["-C", normalizedRepo, "commit", "-m", message], {
        timeout: 30_000,
      });
      const { stdout: hashOut } = await execFileAsync(
        "git",
        ["-C", normalizedRepo, "rev-parse", "--short", "HEAD"],
        { timeout: 3_000 },
      );
      hash = hashOut.trim();
    } catch (error) {
      const detail =
        error && typeof error === "object" && "stderr" in error
          ? String((error as { stderr?: unknown }).stderr || "").trim()
          : "";
      const fallback = error instanceof Error ? error.message : "提交失败";
      return c.json({ error: detail || fallback }, 500);
    }

    if (!push) {
      return c.json({ ok: true, hash, message, pushed: false });
    }

    const pushResult = await runSafePush(normalizedRepo, targetBranch);
    if (pushResult.ok) {
      return c.json({
        ok: true,
        hash,
        message,
        pushed: true,
        ...(pushResult.upstream ? { upstream: pushResult.upstream } : {}),
      });
    }
    return c.json({
      ok: true,
      hash,
      message,
      pushed: false,
      pushError: pushResult.error,
      ...(pushResult.needsUpstream ? { needsUpstream: true } : {}),
      ...(pushResult.branch ? { branch: pushResult.branch } : {}),
      ...(pushResult.remoteBranches ? { remoteBranches: pushResult.remoteBranches } : {}),
    });
  });

  // 独立推送接口：用于直接推送已提交但尚未推送到远端的本地提交（可选绑定目标远端分支，绝不强推）。
  app.post("/api/local-git-push", async (c) => {
    const actor = await sessionActor(c.req.raw);
    if (!actor) return c.json({ error: "请先登录" }, 401);

    let repoPath = "";
    let targetBranch: string | null = null;
    try {
      const body = (await c.req.json()) as { repoPath?: unknown; targetBranch?: unknown };
      if (typeof body?.repoPath === "string") repoPath = body.repoPath.trim();
      if (body?.targetBranch !== undefined && body?.targetBranch !== null && body?.targetBranch !== "") {
        targetBranch = normalizeTargetBranch(body.targetBranch);
        if (!targetBranch) return c.json({ error: "目标远端分支名格式无效" }, 400);
      }
    } catch {
      return c.json({ error: "请求体格式无效" }, 400);
    }
    if (!repoPath || !path.isAbsolute(repoPath)) {
      return c.json({ error: "仓库路径无效" }, 400);
    }
    const scanRoot = path.join(homedir(), "Documents", "pro");
    const normalizedRepo = path.resolve(repoPath);
    if (!isInsideRoot(normalizedRepo, scanRoot) || !isGitRepoDir(normalizedRepo)) {
      return c.json({ error: "目标目录不是允许推送的 Git 仓库" }, 403);
    }
    const pushResult = await runSafePush(normalizedRepo, targetBranch);
    if (pushResult.ok) {
      return c.json({
        ok: true,
        output: pushResult.output,
        ...(pushResult.upstream ? { upstream: pushResult.upstream } : {}),
      });
    }
    return c.json(
      {
        error: pushResult.error,
        ...(pushResult.needsUpstream ? { needsUpstream: true } : {}),
        ...(pushResult.branch ? { branch: pushResult.branch } : {}),
        ...(pushResult.remoteBranches ? { remoteBranches: pushResult.remoteBranches } : {}),
      },
      pushResult.needsUpstream ? 409 : 500,
    );
  });
}
