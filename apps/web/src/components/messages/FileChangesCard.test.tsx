// @vitest-environment jsdom

import { createUnifiedFileDiff } from "@rakazo/core";
import { flushSync } from "react-dom";
import { createRoot } from "react-dom/client";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";
import { extractMessageFileChanges, extractReferencedProjects } from "../../lib/chat/file-changes";
import { ChangesReviewPanel } from "../../pages/shell/changes/ChangesReviewPanel";
import { FileChangesCard } from "./FileChangesCard";

const SAMPLE_DIFF = [
  "diff --git a/apps/web/src/demo.tsx b/apps/web/src/demo.tsx",
  "--- a/apps/web/src/demo.tsx",
  "+++ b/apps/web/src/demo.tsx",
  "@@ -1,3 +1,4 @@",
  " const a = 1;",
  "-const b = 2;",
  "+const b = 3;",
  "+const c = 4;",
  " export { a, b };",
].join("\n");

describe("createUnifiedFileDiff", () => {
  it("generates accurate unified diff headers and counts", () => {
    const result = createUnifiedFileDiff(
      "apps/web/src/demo.tsx",
      "const a = 1;\nconst b = 2;\nexport { a, b };",
      "const a = 1;\nconst b = 3;\nconst c = 4;\nexport { a, b };",
    );
    expect(result).not.toBeNull();
    expect(result?.additions).toBe(2);
    expect(result?.deletions).toBe(1);
    expect(result?.diff).toContain("diff --git a/apps/web/src/demo.tsx b/apps/web/src/demo.tsx");
    expect(result?.diff).toContain("@@ -1,3 +1,4 @@");
    expect(result?.diff).toContain("-const b = 2;");
    expect(result?.diff).toContain("+const c = 4;");
  });

  it("returns null when content is unchanged", () => {
    expect(createUnifiedFileDiff("a.ts", "same", "same")).toBeNull();
  });
});

describe("extractMessageFileChanges", () => {
  it("reads explicit file_changes blocks", () => {
    const files = extractMessageFileChanges({
      blocks: [
        {
          kind: "file_changes",
          files: [
            { path: "apps/web/src/demo.tsx", additions: 2, deletions: 1, diff: SAMPLE_DIFF },
            { path: "package-lock.json", additions: 3, deletions: 3, diff: SAMPLE_DIFF },
            { path: "package.lock.json", additions: 1, deletions: 1, diff: SAMPLE_DIFF },
          ],
        },
      ],
    });
    expect(files).toHaveLength(1);
    expect(files[0]?.path).toBe("apps/web/src/demo.tsx");
  });

  it("falls back to fenced unified diff blocks in text messages", () => {
    const files = extractMessageFileChanges({
      blocks: [{ kind: "text", text: `Updated code:\n\`\`\`diff\n${SAMPLE_DIFF}\n\`\`\`` }],
    });
    expect(files).toHaveLength(1);
    expect(files[0]?.additions).toBe(2);
    expect(files[0]?.deletions).toBe(1);
  });
});

describe("extractReferencedProjects", () => {
  it("extracts project names from bot instructions and messages", () => {
    const projects = extractReferencedProjects(
      { name: "需求 Bot", instructions: "负责 hobbit-manager-intl 与 falcon-intl" },
      [{ blocks: [{ kind: "text", text: "已修改 hobbit-omnicenter，保留 hobbit-manager-intl。" }] }],
    );
    expect(projects).toEqual([
      "hobbit-manager-intl",
      "falcon-intl",
      "hobbit-omnicenter",
    ]);
  });

  it("returns empty array when bot and conversation do not reference any project", () => {
    const projects = extractReferencedProjects(
      { name: "日程助手", instructions: "帮我管理每天的待办事项" },
      [{ blocks: [{ kind: "text", text: "明天下午三点开会" }] }],
    );
    expect(projects).toEqual([]);
  });
});

describe("FileChangesCard", () => {
  it("collapses/expands file list and triggers review with focused path", () => {
    const onReview = vi.fn();
    const container = document.createElement("div");
    const root = createRoot(container);
    flushSync(() =>
      root.render(
        <FileChangesCard
          messageId="m-1"
          files={[
            { path: "apps/web/src/demo.tsx", additions: 2, deletions: 1, diff: SAMPLE_DIFF },
            { path: "packages/i18n/messages.po", additions: 4, deletions: 0, diff: SAMPLE_DIFF },
          ]}
          onReview={onReview}
        />,
      ),
    );
    expect(container.textContent).toContain("+6");
    expect(container.textContent).toContain("-1");
    expect(container.textContent).toContain("demo.tsx");
    expect(container.textContent).toContain("messages.po");

    // 点击「审查」打开本轮汇总。
    flushSync(() =>
      container.querySelector<HTMLButtonElement>('[data-testid="file-changes-review-btn"]')?.click(),
    );
    expect(onReview).toHaveBeenCalledWith({ messageId: "m-1" });

    // 点击具体文件行传递 focusPath。
    flushSync(() =>
      container.querySelector<HTMLButtonElement>('[data-testid="file-change-row"]')?.click(),
    );
    expect(onReview).toHaveBeenCalledWith({ messageId: "m-1", focusPath: "apps/web/src/demo.tsx" });

    // 折叠与重新展开文件列表。
    const toggle = container.querySelector<HTMLButtonElement>(
      '[data-testid="file-changes-toggle"]',
    )!;
    flushSync(() => toggle.click());
    expect(container.querySelector('[data-testid="file-changes-list"]')).toBeNull();
    flushSync(() => toggle.click());
    expect(container.querySelector('[data-testid="file-changes-list"]')).not.toBeNull();
    root.unmount();
  });
});

describe("ChangesReviewPanel", () => {
  it("renders side-by-side split diff rows by default and switches to unified", () => {
    const container = document.createElement("div");
    const root = createRoot(container);
    flushSync(() =>
      root.render(
        <ChangesReviewPanel
          turns={[
            {
              messageId: "m-1",
              createdAt: "2026-12-29T09:00:00Z",
              files: [{ path: "apps/web/src/demo.tsx", additions: 2, deletions: 1, diff: SAMPLE_DIFF }],
            },
          ]}
          activeMessageId="m-1"
          onClose={() => {}}
        />,
      ),
    );
    expect(container.querySelector('[data-testid="diff-split-table"]')).not.toBeNull();
    const rows = [...container.querySelectorAll('[data-testid="diff-split-row"]')];
    expect(rows).toHaveLength(4);
    // 第 2 行左右并排对照：左红 const b = 2; / 右绿 const b = 3;
    expect(rows[1]?.textContent).toContain("const b = 2;");
    expect(rows[1]?.textContent).toContain("const b = 3;");
    expect(rows[1]?.innerHTML).toContain("bg-rose-500/15");
    expect(rows[1]?.innerHTML).toContain("bg-emerald-500/15");
    // 第 3 行左侧占位空白，右侧绿底新增 const c = 4;
    expect(rows[2]?.textContent).toContain("const c = 4;");
    expect(rows[2]?.innerHTML).toContain("bg-muted/20");
    expect(rows[2]?.innerHTML).toContain("bg-emerald-500/15");

    // 验证中间拖拽分割线存在且支持键盘微调比例。
    const divider = container.querySelector<HTMLElement>('[data-testid="diff-split-divider"]');
    expect(divider).not.toBeNull();
    expect(divider?.getAttribute("aria-valuenow")).toBe("50");
    flushSync(() => {
      divider?.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    });
    expect(divider?.getAttribute("aria-valuenow")).toBe("54");
    flushSync(() => {
      divider?.dispatchEvent(new MouseEvent("dblclick", { bubbles: true }));
    });
    expect(divider?.getAttribute("aria-valuenow")).toBe("50");

    // 切换到统一（上下）视图
    flushSync(() =>
      container.querySelector<HTMLButtonElement>('[data-testid="diff-layout-unified"]')?.click(),
    );
    expect(container.querySelector('[data-testid="diff-unified-table"]')).not.toBeNull();
    root.unmount();
  });

  it("exposes split table markup in SSR output", () => {
    const html = renderToStaticMarkup(
      <ChangesReviewPanel
        turns={[
          {
            messageId: "m-1",
            createdAt: "2026-12-29T09:00:00Z",
            files: [{ path: "apps/web/src/demo.tsx", additions: 2, deletions: 1, diff: SAMPLE_DIFF }],
          },
        ]}
        activeMessageId="m-1"
        onClose={() => {}}
      />,
    );
    expect(html).toContain('data-testid="diff-split-table"');
  });

  it("defaults to grouped local repos view with per-project commit-and-push action", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          repos: [
            {
              name: "hobbit-manager-intl",
              path: "/Users/test/Documents/pro/manager/hobbit-manager-intl",
              branch: "ua2r",
              ahead: 1,
              files: [
                { path: "src/a.js", additions: 5, deletions: 10, diff: SAMPLE_DIFF },
              ],
            },
            {
              name: "hobbit-omnicenter",
              path: "/Users/test/Documents/pro/hobbit-omnicenter",
              branch: "feature_ua2",
              ahead: 0,
              files: [
                { path: "src/main.js", additions: 11, deletions: 2, diff: SAMPLE_DIFF },
              ],
            },
            {
              name: "falcon-intl",
              path: "/Users/test/Documents/pro/falcon-intl",
              branch: "main",
              ahead: 0,
              files: [],
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    );
    const container = document.createElement("div");
    const root = createRoot(container);
    try {
      flushSync(() =>
        root.render(
          <ChangesReviewPanel
            turns={[
              {
                messageId: "m-1",
                createdAt: "2026-12-29T09:00:00Z",
                files: [{ path: "src/a.js", additions: 5, deletions: 10, diff: SAMPLE_DIFF }],
              },
            ]}
            projects={["hobbit-manager-intl", "hobbit-omnicenter", "falcon-intl"]}
            onClose={() => {}}
          />,
        ),
      );
      await new Promise((resolve) => setTimeout(resolve, 20));
      flushSync(() => {});

      const groups = [...container.querySelectorAll('[data-testid="diff-project-group"]')];
      // 仅展示有改动的 2 个项目分组，各自紧贴自己的 diff 文件；无改动的 falcon-intl 不列出来。
      expect(groups).toHaveLength(2);
      expect(groups[0]?.textContent).toContain("hobbit-manager-intl");
      expect(groups[0]?.textContent).toContain("ua2r");
      expect(groups[0]?.textContent).toContain("a.js");
      expect(groups[1]?.textContent).toContain("hobbit-omnicenter");
      expect(groups[1]?.textContent).toContain("main.js");
      expect(container.textContent).not.toContain("falcon-intl");
      // 顶部汇总所有项目行数（+5+11=+16，-10-2=-12）
      expect(container.textContent).toContain("+16");
      expect(container.textContent).toContain("-12");
      // 每个项目都有统一的「提交并推送」按钮，不再提供「仅提交」。
      expect(groups[0]?.querySelector('[data-testid="diff-project-push-btn"]')?.textContent).toContain(
        "提交并推送",
      );
      expect(groups[1]?.querySelector('[data-testid="diff-project-push-btn"]')?.textContent).toContain(
        "提交并推送",
      );

      // 点击第二个项目的「提交并推送」，输入框就地展开在该项目分组内。
      flushSync(() => {
        groups[1]?.querySelector<HTMLButtonElement>('[data-testid="diff-project-push-btn"]')?.click();
      });
      const commitBar = groups[1]?.querySelector('[data-testid="diff-commit-bar"]');
      expect(commitBar).not.toBeNull();
      expect(commitBar?.textContent).toContain("feature_ua2");
      expect(commitBar?.querySelector('[data-testid="diff-commit-submit-btn"]')).toBeNull();
      expect(commitBar?.querySelector('[data-testid="diff-commit-push-btn"]')?.textContent).toContain(
        "确认推送",
      );
    } finally {
      fetchSpy.mockRestore();
      root.unmount();
    }
  });

  it("shows remote target branch picker when local branch has no upstream", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          repos: [
            {
              name: "hobbit-manager-intl",
              path: "/Users/test/Documents/pro/manager/hobbit-manager-intl",
              branch: "ua2r",
              upstream: null,
              ahead: null,
              remoteBranches: ["feature_20261210_sa_ua2_ai_report", "master"],
              files: [{ path: "src/a.js", additions: 2, deletions: 1, diff: SAMPLE_DIFF }],
            },
          ],
        }),
        { status: 200, headers: { "content-type": "application/json" } },
      ),
    );
    const container = document.createElement("div");
    const root = createRoot(container);
    try {
      flushSync(() =>
        root.render(
          <ChangesReviewPanel
            turns={[]}
            projects={["hobbit-manager-intl"]}
            onClose={() => {}}
          />,
        ),
      );
      await new Promise((resolve) => setTimeout(resolve, 20));
      flushSync(() => {});

      expect(container.textContent).toContain("未绑定远端");
      flushSync(() => {
        container
          .querySelector<HTMLButtonElement>('[data-testid="diff-project-push-btn"]')
          ?.click();
      });
      const select = container.querySelector<HTMLSelectElement>(
        '[data-testid="diff-target-branch-select"]',
      );
      expect(select).not.toBeNull();
      expect(select?.value).toBe("feature_20261210_sa_ua2_ai_report");

      fetchSpy.mockResolvedValueOnce(
        new Response(
          JSON.stringify({
            ok: true,
            hash: "abc1234",
            message: "chore: 更新 a.js",
            pushed: true,
            upstream: "origin/feature_20261210_sa_ua2_ai_report",
          }),
          { status: 200, headers: { "content-type": "application/json" } },
        ),
      );
      fetchSpy.mockResolvedValueOnce(
        new Response(JSON.stringify({ repos: [] }), {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
      );
      flushSync(() => {
        container
          .querySelector<HTMLButtonElement>('[data-testid="diff-commit-push-btn"]')
          ?.click();
      });
      await new Promise((resolve) => setTimeout(resolve, 20));
      flushSync(() => {});

      const commitCall = fetchSpy.mock.calls.find(([url]) => url === "/api/local-git-commit");
      expect(commitCall).toBeDefined();
      const body = JSON.parse(String(commitCall?.[1]?.body ?? "{}")) as {
        targetBranch?: string;
        push?: boolean;
      };
      expect(body.targetBranch).toBe("feature_20261210_sa_ua2_ai_report");
      expect(body.push).toBe(true);
      expect(container.querySelector('[data-testid="diff-commit-notice"]')?.textContent).toContain(
        "origin/feature_20261210_sa_ua2_ai_report",
      );
    } finally {
      fetchSpy.mockRestore();
      root.unmount();
    }
  });

  it("stays in local view instead of falling back to stale history snapshots when working tree is clean", async () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch").mockResolvedValueOnce(
      new Response(JSON.stringify({ repos: [] }), {
        status: 200,
        headers: { "content-type": "application/json" },
      }),
    );
    const container = document.createElement("div");
    const root = createRoot(container);
    try {
      flushSync(() =>
        root.render(
          <ChangesReviewPanel
            turns={[
              {
                messageId: "old-m",
                createdAt: "2026-12-29T09:00:00Z",
                files: [{ path: "src/main.js", additions: 6, deletions: 2, diff: SAMPLE_DIFF }],
              },
            ]}
            projects={["hobbit-omnicenter"]}
            onClose={() => {}}
          />,
        ),
      );
      await new Promise((resolve) => setTimeout(resolve, 20));
      flushSync(() => {});

      expect(container.querySelector('[data-testid="diff-local-empty"]')).not.toBeNull();
      expect(container.querySelector('[data-testid="diff-review-file"]')).toBeNull();
      expect(container.textContent).not.toContain("All");
      expect(container.textContent).not.toContain("查看对话历史快照");
    } finally {
      fetchSpy.mockRestore();
      root.unmount();
    }
  });
});
