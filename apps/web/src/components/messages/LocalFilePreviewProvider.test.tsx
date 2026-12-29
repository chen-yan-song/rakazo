// @vitest-environment jsdom

import { ChatMarkdown } from "@rakazo/chat-ui/web";
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, it, vi } from "vitest";
import { LocalFilePreviewProvider, LocalFileWorkspaceScope } from "./LocalFilePreviewProvider";

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  delete (window as { rakazoDesktop?: unknown }).rakazoDesktop;
});

it("点击消息里的本地文件胶囊后打开右侧抽屉并展示预览内容", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const readPreview = vi.fn().mockResolvedValue({
    ok: true,
    path: "/Users/dev/demo.ts",
    name: "demo.ts",
    kind: "code",
    mimeType: "text/plain",
    size: 40,
    text: "const a = 1;\nconst b = 2;\n",
  });
  const openInEditor = vi.fn().mockResolvedValue({ ok: true });
  const open = vi.fn().mockResolvedValue({ ok: true });
  const reveal = vi.fn().mockResolvedValue({ ok: true });
  Object.defineProperty(window, "rakazoDesktop", {
    configurable: true,
    value: {
      platform: "darwin",
      localFile: { readPreview, open, reveal, openInEditor },
    },
  });

  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(
      <LocalFilePreviewProvider>
        <ChatMarkdown>{"查看 `/Users/dev/demo.ts:2` 的实现。"}</ChatMarkdown>
      </LocalFilePreviewProvider>,
    );
  });

  const chip = container.querySelector<HTMLButtonElement>(
    "[data-local-file-path='/Users/dev/demo.ts']",
  );
  expect(chip).not.toBeNull();

  await act(async () => chip?.click());
  await vi.waitFor(() => expect(readPreview).toHaveBeenCalledWith("/Users/dev/demo.ts"));

  const drawer = container.querySelector("[data-testid='local-file-preview-drawer']");
  expect(drawer).not.toBeNull();
  expect(drawer?.textContent).toContain("demo.ts");
  expect(drawer?.textContent).toContain("const b = 2;");

  const cursorBtn = drawer?.querySelector<HTMLButtonElement>(
    "button[aria-label='在 Cursor 中打开']",
  );
  await act(async () => cursorBtn?.click());
  expect(openInEditor).toHaveBeenCalledWith("/Users/dev/demo.ts", 2, undefined);

  await act(async () => root.unmount());
  container.remove();
});

it("点击 Bot 工作区相对路径（含空格和中文标点）后通过 rpc.computer.readFile 预览 Markdown", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const targetPath = "shared/需求资料/4222-KSA-CRM 分配策略，名单顺序优化/需求.md";
  const readFile = vi.fn().mockResolvedValue({
    path: targetPath,
    content: "# 需求文档\n\n分配策略说明",
  });
  const mockRpc = {
    computer: {
      readFile,
      files: vi.fn().mockResolvedValue([]),
      downloadFile: vi.fn(),
    },
  } as unknown as Parameters<typeof LocalFileWorkspaceScope>[0]["rpc"];

  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(
      <LocalFilePreviewProvider>
        <LocalFileWorkspaceScope botId="bot-1" rpc={mockRpc}>
          <ChatMarkdown>{`我也记到了本地 \`${targetPath}\` 里。`}</ChatMarkdown>
        </LocalFileWorkspaceScope>
      </LocalFilePreviewProvider>,
    );
  });

  const chip = container.querySelector<HTMLButtonElement>(`[data-local-file-path='${targetPath}']`);
  expect(chip).not.toBeNull();

  await act(async () => chip?.click());
  await vi.waitFor(() =>
    expect(readFile).toHaveBeenCalledWith({ botId: "bot-1", path: targetPath }),
  );

  const drawer = container.querySelector("[data-testid='local-file-preview-drawer']");
  expect(drawer?.textContent).toContain("Bot 工作区");
  expect(drawer?.textContent).toContain("需求文档");
  expect(drawer?.textContent).toContain("分配策略说明");

  await act(async () => root.unmount());
  container.remove();
});

it("预览 Markdown 文档时可点击内部相对路径链接（含 %20 与中文）并自动基于当前目录解析", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const readmePath = "shared/需求资料/README.md";
  const targetPath = "shared/需求资料/4222-KSA-CRM 分配策略，名单顺序优化/需求.md";
  const readFile = vi.fn().mockImplementation(async ({ path }: { path: string }) => {
    if (path === readmePath) {
      return {
        path: readmePath,
        content: "| #4222 | [4222需求](./4222-KSA-CRM%20分配策略，名单顺序优化/需求.md) |",
      };
    }
    return { path: targetPath, content: "# 4222 详情" };
  });
  const mockRpc = {
    computer: {
      readFile,
      files: vi.fn().mockResolvedValue([]),
      downloadFile: vi.fn(),
    },
  } as unknown as Parameters<typeof LocalFileWorkspaceScope>[0]["rpc"];

  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(
      <LocalFilePreviewProvider>
        <LocalFileWorkspaceScope botId="bot-1" rpc={mockRpc}>
          <ChatMarkdown>{`查看 \`${readmePath}\``}</ChatMarkdown>
        </LocalFileWorkspaceScope>
      </LocalFilePreviewProvider>,
    );
  });

  const readmeChip = container.querySelector<HTMLButtonElement>(
    `[data-local-file-path='${readmePath}']`,
  );
  await act(async () => readmeChip?.click());
  await vi.waitFor(() =>
    expect(readFile).toHaveBeenCalledWith({ botId: "bot-1", path: readmePath }),
  );

  const drawer = container.querySelector("[data-testid='local-file-preview-drawer']");
  const innerChip = drawer?.querySelector<HTMLButtonElement>(
    "[data-local-file-path='./4222-KSA-CRM 分配策略，名单顺序优化/需求.md']",
  );
  expect(innerChip).not.toBeNull();
  await act(async () => innerChip?.click());
  await vi.waitFor(() =>
    expect(readFile).toHaveBeenCalledWith({ botId: "bot-1", path: targetPath }),
  );
  expect(drawer?.textContent).toContain("4222 详情");

  await act(async () => root.unmount());
  container.remove();
});

it("点击被截断的目录前缀路径遇服务端报错时，自动匹配上级目录唯一条目打开", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const truncatedPath = "shared/需求资料/4222-KSA-CRM";
  const realDir = "shared/需求资料/4222-KSA-CRM 分配策略，名单顺序优化";
  const files = vi.fn().mockImplementation(async ({ path }: { path: string }) => {
    if (path === "shared/需求资料") {
      return [{ path: realDir, kind: "dir", size: 0 }];
    }
    if (path === realDir) {
      return [{ path: `${realDir}/需求.md`, kind: "file", size: 120 }];
    }
    throw new Error("Internal server error");
  });
  const readFile = vi.fn().mockRejectedValue(new Error("Internal server error"));
  const mockRpc = {
    computer: { readFile, files, downloadFile: vi.fn() },
  } as unknown as Parameters<typeof LocalFileWorkspaceScope>[0]["rpc"];

  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(
      <LocalFilePreviewProvider>
        <LocalFileWorkspaceScope botId="bot-1" rpc={mockRpc}>
          <ChatMarkdown>{`目录 ${truncatedPath}`}</ChatMarkdown>
        </LocalFileWorkspaceScope>
      </LocalFilePreviewProvider>,
    );
  });

  const chip = container.querySelector<HTMLButtonElement>(
    `[data-local-file-path='${truncatedPath}']`,
  );
  expect(chip).not.toBeNull();
  await act(async () => chip?.click());

  await vi.waitFor(() => expect(files).toHaveBeenCalledWith({ botId: "bot-1", path: realDir }));
  const drawer = container.querySelector("[data-testid='local-file-preview-drawer']");
  expect(drawer?.textContent).toContain("需求.md");
  expect(drawer?.textContent).not.toContain("Internal server error");

  await act(async () => root.unmount());
  container.remove();
});

it("在浏览器无桌面桥接时仍可打开抽屉并降级提示", async () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  const container = document.createElement("div");
  document.body.append(container);
  const root = createRoot(container);
  await act(async () => {
    root.render(
      <LocalFilePreviewProvider>
        <ChatMarkdown>{"打开 [README](file:///Users/dev/README.md)"}</ChatMarkdown>
      </LocalFilePreviewProvider>,
    );
  });

  const chip = container.querySelector<HTMLButtonElement>(
    "[data-local-file-path='/Users/dev/README.md']",
  );
  await act(async () => chip?.click());

  const drawer = container.querySelector("[data-testid='local-file-preview-drawer']");
  expect(drawer?.textContent).toContain("浏览器环境");
  expect(drawer?.textContent).toContain("在 Cursor 中打开");

  await act(async () => root.unmount());
  container.remove();
});
