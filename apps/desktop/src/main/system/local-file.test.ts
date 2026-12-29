import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  normalizeLocalFilePath,
  openLocalFile,
  openLocalFileInEditor,
  readLocalFilePreview,
  revealLocalFile,
} from "./local-file.js";

const tempDirs: string[] = [];

async function makeTempDir() {
  const dir = await mkdtemp(path.join(os.tmpdir(), "rakazo-local-file-"));
  tempDirs.push(dir);
  return dir;
}

afterEach(async () => {
  while (tempDirs.length > 0) {
    const dir = tempDirs.pop();
    if (dir) await rm(dir, { recursive: true, force: true });
  }
});

describe("normalizeLocalFilePath", () => {
  it("支持 file:// URL、~ 展开与普通绝对路径", () => {
    expect(normalizeLocalFilePath("file:///tmp/demo%20file.txt")).toBe(
      path.resolve("/tmp/demo file.txt"),
    );
    expect(normalizeLocalFilePath("~/notes/a.md")).toBe(
      path.resolve(path.join(os.homedir(), "notes/a.md")),
    );
    expect(normalizeLocalFilePath("/tmp/../tmp/hello.ts")).toBe(path.resolve("/tmp/hello.ts"));
  });

  it("拒绝相对路径、空白与含空字节的输入", () => {
    expect(normalizeLocalFilePath("relative/a.ts")).toBeNull();
    expect(normalizeLocalFilePath("   ")).toBeNull();
    expect(normalizeLocalFilePath("/tmp/bad\0.txt")).toBeNull();
    expect(normalizeLocalFilePath(123)).toBeNull();
  });
});

describe("readLocalFilePreview", () => {
  it("读取 Markdown、代码与目录预览", async () => {
    const dir = await makeTempDir();
    const mdFile = path.join(dir, "readme.md");
    const tsFile = path.join(dir, "index.ts");
    await mkdir(path.join(dir, "sub"));
    await writeFile(mdFile, "# Hello\nworld", "utf8");
    await writeFile(tsFile, "export const x = 1;\n", "utf8");

    const md = await readLocalFilePreview(mdFile);
    expect(md).toMatchObject({ ok: true, kind: "markdown", text: "# Hello\nworld" });

    const ts = await readLocalFilePreview(tsFile);
    expect(ts).toMatchObject({ ok: true, kind: "code", text: "export const x = 1;\n" });

    const dirPreview = await readLocalFilePreview(dir);
    expect(dirPreview.ok).toBe(true);
    if (dirPreview.ok) {
      expect(dirPreview.kind).toBe("directory");
      expect(dirPreview.entries?.[0]?.name).toBe("sub");
      expect(dirPreview.entries?.[0]?.isDirectory).toBe(true);
    }
  });

  it("文件不存在时返回 parentPath", async () => {
    const dir = await makeTempDir();
    const missing = path.join(dir, "missing.txt");
    const result = await readLocalFilePreview(missing);
    expect(result).toMatchObject({
      ok: false,
      reason: "not_found",
      parentPath: dir,
    });
  });

  it("超过 512KB 的文本文件截断并标记 truncated", async () => {
    const dir = await makeTempDir();
    const large = path.join(dir, "large.log");
    await writeFile(large, "a".repeat(600 * 1024), "utf8");
    const result = await readLocalFilePreview(large);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.truncated).toBe(true);
      expect(result.text?.length).toBe(512 * 1024);
    }
  });
});

describe("本地文件操作安全策略", () => {
  it("可执行脚本禁止直接运行，改为定位显示", async () => {
    const dir = await makeTempDir();
    const script = path.join(dir, "run.sh");
    await writeFile(script, "#!/bin/sh\necho hi\n", "utf8");
    const shellOps = {
      openPath: vi.fn().mockResolvedValue(""),
      showItemInFolder: vi.fn(),
      openExternal: vi.fn().mockResolvedValue(undefined),
    };

    const result = await openLocalFile(script, shellOps);
    expect(result).toEqual({ ok: true, revealedInstead: true });
    expect(shellOps.showItemInFolder).toHaveBeenCalledWith(script);
    expect(shellOps.openPath).not.toHaveBeenCalled();
  });

  it("普通文件调用 openPath，缺失文件 reveal 回退打开父目录", async () => {
    const dir = await makeTempDir();
    const note = path.join(dir, "note.txt");
    const missing = path.join(dir, "gone.txt");
    await writeFile(note, "hi", "utf8");
    const shellOps = {
      openPath: vi.fn().mockResolvedValue(""),
      showItemInFolder: vi.fn(),
      openExternal: vi.fn().mockResolvedValue(undefined),
    };

    expect(await openLocalFile(note, shellOps)).toEqual({ ok: true });
    expect(shellOps.openPath).toHaveBeenCalledWith(note);

    expect(await revealLocalFile(missing, shellOps)).toEqual({ ok: true });
    expect(shellOps.openPath).toHaveBeenCalledWith(dir);
  });

  it("在编辑器打开优先唤起 cursor://，失败回退 vscode://", async () => {
    const shellOps = {
      openPath: vi.fn().mockResolvedValue(""),
      showItemInFolder: vi.fn(),
      openExternal: vi
        .fn()
        .mockRejectedValueOnce(new Error("cursor not installed"))
        .mockResolvedValueOnce(undefined),
    };

    const result = await openLocalFileInEditor("/tmp/demo file.ts", 42, 7, shellOps);
    expect(result).toEqual({ ok: true });
    expect(shellOps.openExternal).toHaveBeenNthCalledWith(
      1,
      "cursor://file/tmp/demo%20file.ts:42:7",
    );
    expect(shellOps.openExternal).toHaveBeenNthCalledWith(
      2,
      "vscode://file/tmp/demo%20file.ts:42:7",
    );
  });
});
