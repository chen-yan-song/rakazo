import { ORPCError } from "@orpc/server";
import type { RouterContext } from "./context.js";

/**
 * 资料库里由 bot 或人存下的链接和参考资料。条目按 bot 分开，跟着空间走：
 * 同一个空间的人都能看到，删除也只需空间内的权限。
 */
export function libraryRoutes(ctx: RouterContext) {
  const { deps, authed } = ctx;

  async function assertBot(spaceId: string, botId: string) {
    const bot = await deps.prisma.bot.findFirst({
      where: { id: botId, spaceId },
      select: { id: true },
    });
    if (!bot) throw new ORPCError("NOT_FOUND", { message: "Bot not found" });
  }

  const toEntry = (row: {
    id: string;
    botId: string;
    kind: string;
    title: string;
    url: string | null;
    description: string | null;
    createdAt: Date;
    updatedAt: Date;
  }) => ({
    id: row.id,
    botId: row.botId,
    kind: row.kind === "reference" ? ("reference" as const) : ("link" as const),
    title: row.title,
    url: row.url,
    description: row.description,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  });

  return {
    library: {
      list: authed.library.list.handler(async ({ context, input }) => {
        await assertBot(context.actor.spaceId, input.botId);
        const rows = await deps.prisma.botLibraryEntry.findMany({
          where: { spaceId: context.actor.spaceId, botId: input.botId },
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        });
        return rows.map(toEntry);
      }),
      add: authed.library.add.handler(async ({ context, input }) => {
        await assertBot(context.actor.spaceId, input.botId);
        const description = input.description?.trim();
        const row = await deps.prisma.botLibraryEntry.create({
          data: {
            spaceId: context.actor.spaceId,
            botId: input.botId,
            kind: input.kind,
            title: input.title,
            url: input.kind === "link" ? (input.url ?? null) : null,
            description: description ? description : null,
            createdByUserId: context.actor.userId,
          },
        });
        await deps.events.publishSpaceChange?.(context.actor.spaceId, "library");
        return toEntry(row);
      }),
      remove: authed.library.remove.handler(async ({ context, input }) => {
        const { count } = await deps.prisma.botLibraryEntry.deleteMany({
          where: { id: input.entryId, spaceId: context.actor.spaceId },
        });
        if (count === 0) throw new ORPCError("NOT_FOUND", { message: "Entry not found" });
        await deps.events.publishSpaceChange?.(context.actor.spaceId, "library");
        return { ok: true as const };
      }),
    },
  };
}
