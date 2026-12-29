import type { ThreadMessage } from "@rakazo/contracts";

type MessageItemLike =
  | { kind: "message"; message: ThreadMessage }
  | { kind: "voiceChat"; messages: ThreadMessage[] };

/**
 * 识别并发任务引发的交错消息段（例如用户连发消息 A、B 后，Bot 先后回复 A、B），
 * 按任务配对重排为「任务 A 提问 → 任务 A 回复，任务 B 提问 → 任务 B 回复」。
 * - 普通单线 1 问 1 答对话保持原顺序完全不变；
 * - 无法匹配到具体用户消息的回复保持在当前段末尾，绝不丢失或隐藏任何消息。
 */
export function orderTranscriptItemsByTask<T extends MessageItemLike>(items: readonly T[]): T[] {
  const result: T[] = [];
  let i = 0;

  while (i < items.length) {
    const item = items[i]!;
    if (item.kind !== "message" || item.message.role !== "user") {
      result.push(item);
      i += 1;
      continue;
    }

    // 收集连续的用户消息（并发发送的多个任务）
    const users: T[] = [];
    while (i < items.length) {
      const cur = items[i]!;
      if (cur.kind === "message" && cur.message.role === "user") {
        users.push(cur);
        i += 1;
      } else {
        break;
      }
    }

    // 只有连发 >= 2 条用户消息时才需要做任务级配对重排
    if (users.length < 2) {
      result.push(...users);
      continue;
    }

    const userIds = new Set(
      users.map((entry) => (entry.kind === "message" ? entry.message.id : "")),
    );
    const repliesByUser = new Map<string, T[]>();
    const unmatched: T[] = [];
    const rawFollowing: T[] = [];

    // 收集紧随其后的 Bot 回复段（直到下一条用户消息或语音通话）
    let j = i;
    let matchedDistinctUsers = 0;
    const seenMatchedUsers = new Set<string>();
    while (j < items.length) {
      const next = items[j]!;
      if (next.kind === "voiceChat" || next.message.role !== "bot") break;
      rawFollowing.push(next);
      const targetId =
        next.message.sourceMessageId && userIds.has(next.message.sourceMessageId)
          ? next.message.sourceMessageId
          : next.message.replyToMessageId && userIds.has(next.message.replyToMessageId)
            ? next.message.replyToMessageId
            : undefined;
      if (targetId) {
        const list = repliesByUser.get(targetId) ?? [];
        list.push(next);
        repliesByUser.set(targetId, list);
        if (!seenMatchedUsers.has(targetId)) {
          seenMatchedUsers.add(targetId);
          matchedDistinctUsers += 1;
        }
      } else {
        unmatched.push(next);
      }
      j += 1;
    }

    // 如果确实有 Bot 回复明确指向不同（或较早的）用户消息，才按任务重新成对排列
    const lastUser = users.at(-1);
    const lastUserId = lastUser?.kind === "message" ? lastUser.message.id : "";
    const pointsToEarlierUser =
      seenMatchedUsers.size > 0 && !(seenMatchedUsers.size === 1 && seenMatchedUsers.has(lastUserId));
    if (matchedDistinctUsers >= 2 || pointsToEarlierUser) {
      for (const userEntry of users) {
        result.push(userEntry);
        const uid = userEntry.kind === "message" ? userEntry.message.id : "";
        const replies = repliesByUser.get(uid);
        if (replies) result.push(...replies);
      }
      result.push(...unmatched);
      i = j;
    } else {
      // 不是并发多任务交错，保持原始时间线
      result.push(...users, ...rawFollowing);
      i = j;
    }
  }

  return result;
}
