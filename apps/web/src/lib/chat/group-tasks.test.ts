import type { ThreadMessage } from "@rakazo/contracts";
import { describe, expect, it } from "vitest";
import { orderTranscriptItemsByTask } from "./group-tasks";

function msg(
  id: string,
  seq: number,
  role: "user" | "bot",
  text: string,
  extra?: Partial<ThreadMessage>,
): { kind: "message"; message: ThreadMessage } {
  return {
    kind: "message",
    message: {
      id,
      threadId: "t-1",
      seq,
      role,
      blocks: [{ kind: "text", text }],
      createdAt: "2026-12-29T09:00:00.000Z",
      ...extra,
    },
  };
}

describe("orderTranscriptItemsByTask", () => {
  it("pairs interleaved parallel user prompts with their matching bot replies", () => {
    const items = [
      msg("u1", 59, "user", "不需要新增 ua2Entry.js"),
      msg("u2", 60, "user", "电脑磁盘快满了，请清理缓存"),
      msg("b1", 61, "bot", "已改好 displayNode.vue", { sourceMessageId: "u1" }),
      msg("b2", 62, "bot", "已清理 uv 缓存 1.4 GiB", { sourceMessageId: "u2" }),
    ];
    const ordered = orderTranscriptItemsByTask(items);
    expect(ordered.map((entry) => entry.message.id)).toEqual(["u1", "b1", "u2", "b2"]);
  });

  it("keeps normal single-turn timeline order unchanged", () => {
    const items = [
      msg("u1", 1, "user", "问题1"),
      msg("b1", 2, "bot", "回答1", { sourceMessageId: "u1" }),
      msg("u2", 3, "user", "问题2"),
      msg("b2", 4, "bot", "回答2", { sourceMessageId: "u2" }),
    ];
    expect(orderTranscriptItemsByTask(items).map((entry) => entry.message.id)).toEqual([
      "u1",
      "b1",
      "u2",
      "b2",
    ]);
  });

  it("keeps unmatched bot replies at the end of the group without dropping any", () => {
    const items = [
      msg("u1", 1, "user", "任务A"),
      msg("u2", 2, "user", "任务B"),
      msg("b1", 3, "bot", "回复A", { sourceMessageId: "u1" }),
      msg("bX", 4, "bot", "系统补充消息"),
    ];
    expect(orderTranscriptItemsByTask(items).map((entry) => entry.message.id)).toEqual([
      "u1",
      "b1",
      "u2",
      "bX",
    ]);
  });
});
