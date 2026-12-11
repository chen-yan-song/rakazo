import * as z from "zod";
import { Id } from "../ids.js";

/** 资料库里由 bot 或人存进去的条目：一条链接，或一份参考资料。 */
export const BotLibraryEntryKindSchema = z.enum(["link", "reference"]);
export type BotLibraryEntryKind = z.infer<typeof BotLibraryEntryKindSchema>;

export const BOT_LIBRARY_TITLE_MAX_LENGTH = 200;
export const BOT_LIBRARY_DESCRIPTION_MAX_LENGTH = 4000;
export const BOT_LIBRARY_URL_MAX_LENGTH = 2048;

export const BotLibraryEntrySchema = z.object({
  id: Id,
  botId: Id,
  kind: BotLibraryEntryKindSchema,
  title: z.string(),
  /** 链接条目才有。 */
  url: z.string().nullable(),
  /** 为什么存它，或这份资料讲什么。 */
  description: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});
export type BotLibraryEntry = z.infer<typeof BotLibraryEntrySchema>;

export const AddBotLibraryEntryInputSchema = z
  .object({
    botId: Id,
    kind: BotLibraryEntryKindSchema,
    title: z.string().trim().min(1).max(BOT_LIBRARY_TITLE_MAX_LENGTH),
    url: z.url().max(BOT_LIBRARY_URL_MAX_LENGTH).optional(),
    description: z.string().trim().max(BOT_LIBRARY_DESCRIPTION_MAX_LENGTH).optional(),
  })
  .superRefine((entry, ctx) => {
    if (entry.kind === "link" && !entry.url) {
      ctx.addIssue({ code: "custom", message: "A link needs a URL.", path: ["url"] });
    }
  });
export type AddBotLibraryEntryInput = z.infer<typeof AddBotLibraryEntryInputSchema>;
