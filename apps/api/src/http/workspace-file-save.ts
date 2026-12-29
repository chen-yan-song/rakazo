import { randomUUID } from "node:crypto";
import {
  createAdapterContext,
  type AgentHomeStore,
  type SandboxProvider,
} from "@rakazo/adapter-kit";
import {
  resolveBotWorkspacePath,
  wakeableComputerRef,
  WorkspacePathError,
} from "@rakazo/adapters";
import type { Actor } from "@rakazo/contracts";
import type { PrismaClient } from "@rakazo/db";
import { parseComputerMode } from "@rakazo/db";
import type { Hono } from "hono";

const MAX_EDIT_TEXT_BYTES = 2 * 1024 * 1024;

/**
 * 挂载 Bot 工作区文本文件保存接口 `POST /api/workspace-file/save`：
 * - 校验登录会话与空间租户归属（仅允许编辑当前用户所属空间内 Bot 的工作区文件）；
 * - 路径经过 `resolveBotWorkspacePath` 严格限制在工作区内；
 * - 电脑运行中直接写入沙箱；电脑停机时写入 `home` 存储，无需手动先接管电脑控制权。
 */
export function mountWorkspaceFileSaveRoute(
  app: Hono,
  deps: {
    prisma: PrismaClient;
    sandbox: SandboxProvider;
    home: AgentHomeStore;
    sessionActor: (request: Request) => Promise<Actor | null>;
  },
) {
  app.post("/api/workspace-file/save", async (c) => {
    const actor = await deps.sessionActor(c.req.raw);
    if (!actor) return c.json({ error: "请先登录" }, 401);

    let botId = "";
    let filePath = "";
    let content = "";
    try {
      const body = (await c.req.json()) as {
        botId?: unknown;
        path?: unknown;
        content?: unknown;
      };
      if (
        typeof body?.botId !== "string" ||
        typeof body?.path !== "string" ||
        typeof body?.content !== "string"
      ) {
        return c.json({ error: "参数不完整" }, 400);
      }
      botId = body.botId.trim();
      filePath = body.path.trim();
      content = body.content;
    } catch {
      return c.json({ error: "请求体格式无效" }, 400);
    }

    if (!botId || !filePath) return c.json({ error: "缺少 botId 或文件路径" }, 400);
    const bytes = Buffer.from(content, "utf8");
    if (bytes.byteLength > MAX_EDIT_TEXT_BYTES) {
      return c.json({ error: "文件超过 2MB，暂不支持在线保存" }, 400);
    }

    const bot = await deps.prisma.bot.findFirst({
      where: { id: botId, spaceId: actor.spaceId },
      include: { computer: true },
    });
    if (!bot || !bot.computer) return c.json({ error: "未找到对应 Bot 或工作区" }, 404);

    let storedPath: string;
    try {
      storedPath = resolveBotWorkspacePath(parseComputerMode(bot.computer.scope), bot.id, filePath);
    } catch (error) {
      if (error instanceof WorkspacePathError) {
        return c.json({ error: error.message }, 400);
      }
      throw error;
    }

    const context = {
      ...createAdapterContext(actor, bot.id, randomUUID()),
      signal: AbortSignal.timeout(15_000),
    };

    try {
      if (bot.computer.state === "running" && bot.computer.providerRef) {
        await deps.sandbox.writeFile(
          await wakeableComputerRef(deps.prisma, bot.computer),
          { path: storedPath, content: bytes },
          context,
        );
      } else {
        await deps.home.writeFile(bot.computer.homeKey, storedPath, content, context);
      }
    } catch (error) {
      return c.json(
        { error: error instanceof Error ? error.message : "保存文件失败" },
        500,
      );
    }

    return c.json({ ok: true, path: filePath, size: bytes.byteLength });
  });
}
