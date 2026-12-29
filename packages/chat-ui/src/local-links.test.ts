import { describe, expect, it } from "vitest";
import {
  decodeLocalFileHref,
  encodeLocalFileHref,
  isAllowedAppProtocolUrl,
  isSuspiciousExternalUrl,
  parseInlineCodeTarget,
  parseLocalFileTarget,
  parseMarkdownFileHref,
  remarkLocalFileAndUrlLinks,
  resolveWorkspaceRelativePath,
} from "./local-links";

describe("parseLocalFileTarget", () => {
  it("解析 file:// URL 与行号", () => {
    expect(parseLocalFileTarget("file:///Users/dev/demo%20app/index.ts#L12-L20")).toEqual({
      path: "/Users/dev/demo app/index.ts",
      scope: "host",
      line: 12,
      endLine: 20,
      displayName: "demo app/index.ts",
    });
  });

  it("解析带空格的宿主机绝对路径与 ~/ 路径并剥离尾部中文标点", () => {
    expect(parseLocalFileTarget("/Users/chenyan/Documents/pro/cursor pro/a.ts:42:7，")).toEqual({
      path: "/Users/chenyan/Documents/pro/cursor pro/a.ts",
      scope: "host",
      line: 42,
      column: 7,
      displayName: "a.ts",
    });
    expect(parseLocalFileTarget("~/Documents/report.pdf。")).toEqual({
      path: "~/Documents/report.pdf",
      scope: "host",
      displayName: "report.pdf",
    });
  });

  it("解析 /home/rakazo 与 Bot 工作区相对路径（含空格和中文标点）", () => {
    expect(
      parseLocalFileTarget("shared/需求资料/4222-KSA-CRM 分配策略，名单顺序优化/需求.md", {
        allowRelative: true,
      }),
    ).toEqual({
      path: "shared/需求资料/4222-KSA-CRM 分配策略，名单顺序优化/需求.md",
      scope: "workspace",
      displayName: "4222-KSA-CRM 分配策略，名单顺序优化/需求.md",
    });
    expect(parseLocalFileTarget("/home/rakazo/shared/需求资料/README.md")).toEqual({
      path: "shared/需求资料/README.md",
      scope: "workspace",
      displayName: "需求资料/README.md",
    });
  });

  it("忽略普通接口路径、命令与非路径文本", () => {
    expect(parseLocalFileTarget("/api/users/list", { allowRelative: true })).toBeNull();
    expect(
      parseLocalFileTarget("/rest/auth/api/user/resetPassword", { allowRelative: true }),
    ).toBeNull();
    expect(parseLocalFileTarget("/threads/123", { allowRelative: true })).toBeNull();
    expect(parseLocalFileTarget("file://remote-host/etc/passwd")).toBeNull();
    expect(parseLocalFileTarget('git commit -m "a.md"', { allowRelative: true })).toBeNull();
    expect(parseLocalFileTarget("console.log", { allowRelative: true })).toBeNull();
    expect(parseLocalFileTarget("formData.email", { allowRelative: true })).toBeNull();
    expect(parseLocalFileTarget("orbctl start", { allowRelative: true })).toBeNull();
  });

  it("encode/decode 往返保持 scope 与行号一致", () => {
    const target = {
      path: "shared/需求资料/4222-KSA-CRM 分配策略，名单顺序优化/需求.md",
      scope: "workspace" as const,
      line: 10,
      endLine: 15,
      displayName: "4222-KSA-CRM 分配策略，名单顺序优化/需求.md",
    };
    const href = encodeLocalFileHref(target);
    expect(decodeLocalFileHref(href)).toEqual(target);
  });
});

describe("parseInlineCodeTarget", () => {
  it("识别反引号里的 URL、宿主机路径与带空格的 Bot 工作区路径", () => {
    expect(parseInlineCodeTarget("https://example.com/docs")).toEqual({
      kind: "url",
      href: "https://example.com/docs",
    });
    expect(parseInlineCodeTarget("/Users/dev/app.ts:9")).toEqual({
      kind: "localFile",
      target: { path: "/Users/dev/app.ts", scope: "host", line: 9, displayName: "app.ts" },
    });
    expect(
      parseInlineCodeTarget("shared/需求资料/4222-KSA-CRM 分配策略，名单顺序优化/需求.md"),
    ).toEqual({
      kind: "localFile",
      target: {
        path: "shared/需求资料/4222-KSA-CRM 分配策略，名单顺序优化/需求.md",
        scope: "workspace",
        displayName: "4222-KSA-CRM 分配策略，名单顺序优化/需求.md",
      },
    });
    expect(parseInlineCodeTarget("orbctl start")).toBeNull();
    expect(parseInlineCodeTarget("git status")).toBeNull();
    expect(parseInlineCodeTarget("PASSWORD_REGEX")).toBeNull();
    expect(parseInlineCodeTarget("console.log")).toBeNull();
    // 源码文件名与仓库内路径不误判为 Bot 工作区文件，保持点击一键复制
    expect(parseInlineCodeTarget("staffSelector.vue")).toBeNull();
    expect(parseInlineCodeTarget("src/components/leads/staffSelector.vue")).toBeNull();
  });
});

describe("协议与可疑外链检查", () => {
  it("允许常用桌面应用协议并拒绝危险协议", () => {
    expect(isAllowedAppProtocolUrl("cursor://file/Users/dev/a.ts:1")).toBe(true);
    expect(isAllowedAppProtocolUrl("vscode://file/Users/dev/a.ts")).toBe(true);
    expect(isAllowedAppProtocolUrl("lark://applink.feishu.cn/client")).toBe(true);
    expect(isAllowedAppProtocolUrl("javascript:alert(1)")).toBe(false);
    expect(isAllowedAppProtocolUrl("file:///etc/passwd")).toBe(false);
  });

  it("拦截 @ 伪装或 xn-- 混淆域名", () => {
    expect(isSuspiciousExternalUrl("https://github.com@evil.test/login")).toBe(true);
    expect(isSuspiciousExternalUrl("https://xn--pple-43d.com")).toBe(true);
    expect(isSuspiciousExternalUrl("https://docs.example.com/guide")).toBe(false);
  });
});

describe("parseMarkdownFileHref 与 resolveWorkspaceRelativePath", () => {
  it("识别并解码 Markdown 表格中的相对路径链接，排除网页与路由链接", () => {
    expect(parseMarkdownFileHref("./4222-KSA-CRM%20分配策略，名单顺序优化/需求.md")).toEqual({
      path: "./4222-KSA-CRM 分配策略，名单顺序优化/需求.md",
      scope: "workspace",
      displayName: "4222-KSA-CRM 分配策略，名单顺序优化/需求.md",
    });
    expect(parseMarkdownFileHref("../README.md")).toEqual({
      path: "../README.md",
      scope: "workspace",
      displayName: "README.md",
    });
    expect(parseMarkdownFileHref("改动点.md")).toEqual({
      path: "改动点.md",
      scope: "workspace",
      displayName: "改动点.md",
    });
    expect(parseMarkdownFileHref("/docs")).toBeNull();
    expect(parseMarkdownFileHref("#top")).toBeNull();
    expect(parseMarkdownFileHref("https://example.com/a.md")).toBeNull();
    expect(parseMarkdownFileHref("page:cmy2vftvf0bel06sa3iruwyne")).toBeNull();
  });

  it("按当前预览文档目录正确拼接与规范化相对路径", () => {
    expect(
      resolveWorkspaceRelativePath(
        "shared/需求资料",
        "./4222-KSA-CRM 分配策略，名单顺序优化/需求.md",
      ),
    ).toBe("shared/需求资料/4222-KSA-CRM 分配策略，名单顺序优化/需求.md");
    expect(
      resolveWorkspaceRelativePath(
        "shared/需求资料/4222-KSA-CRM 分配策略，名单顺序优化",
        "../README.md",
      ),
    ).toBe("shared/需求资料/README.md");
    expect(resolveWorkspaceRelativePath("shared/需求资料/4222-x", "shared/其他/b.md")).toBe(
      "shared/其他/b.md",
    );
  });
});

describe("remarkLocalFileAndUrlLinks", () => {
  it("将紧贴中文标点的 URL、裸本地路径与 shared/ 工作区路径转为链接节点并保留标点", () => {
    type TestNode = { type: string; value?: string; url?: string; children?: TestNode[] };
    const tree: TestNode = {
      type: "root",
      children: [
        {
          type: "paragraph",
          children: [
            {
              type: "text",
              value: "详见https://example.com/a，以及 /Users/dev/test.md:8 和 shared/notes/a.md。",
            },
          ],
        },
      ],
    };
    remarkLocalFileAndUrlLinks()(tree);
    const nodes = tree.children?.[0]?.children ?? [];
    expect(nodes.some((node) => node.type === "link" && node.url === "https://example.com/a")).toBe(
      true,
    );
    const localNodes = nodes.filter(
      (node) => node.type === "link" && node.url?.startsWith("rakazo-local-file:"),
    );
    expect(localNodes).toHaveLength(2);
    expect(decodeLocalFileHref(localNodes[0]?.url)).toMatchObject({
      path: "/Users/dev/test.md",
      scope: "host",
      line: 8,
    });
    expect(decodeLocalFileHref(localNodes[1]?.url)).toMatchObject({
      path: "shared/notes/a.md",
      scope: "workspace",
    });
    expect(nodes.at(-1)).toEqual({ type: "text", value: "。" });
  });
});
