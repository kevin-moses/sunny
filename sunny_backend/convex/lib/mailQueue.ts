import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { requeue } from "./mailPool";
import { trustIn } from "./trustedSenders";

type Settled = Partial<Doc<"mailItems">> & { state: "done" | "failed" };

export function wasJudged(item: Doc<"mailItems">): boolean {
  return item.verdict !== undefined;
}

export async function startQueue(
  ctx: MutationCtx,
  trustId: Id<"trustedSenders">,
  waiting: Id<"mailItems">[],
  now: number,
): Promise<void> {
  const queue = [...waiting];
  for (const itemId of waiting) {
    const item = await ctx.db.get(itemId);
    if (item?.state === "queued" || item?.state === "triaging") break;
    if (item?.state === "done" || item?.state === "waiting") {
      await requeue(ctx, item, now, { allowance: "reset", withJob: true });
      break;
    }
    queue.shift();
  }
  await ctx.db.patch(trustId, { rereadQueue: queue });
}

export async function settleItem(
  ctx: MutationCtx,
  item: Doc<"mailItems">,
  now: number,
  settled: Settled,
): Promise<void> {
  await ctx.db.patch(item._id, { ...settled, leaseUntil: undefined });
  const trust = item.sender && (await trustIn(ctx, item.householdId, item.sender));
  if (!trust || !trust.rereadQueue.includes(item._id)) return;
  const waiting = trust.rereadQueue.filter((id) => id !== item._id);
  await startQueue(ctx, trust._id, waiting, now);
}

export async function settleUnread(
  ctx: MutationCtx,
  item: Doc<"mailItems">,
  now: number,
  unread: Settled,
): Promise<void> {
  await settleItem(ctx, item, now, wasJudged(item) ? { state: "done" } : unread);
}

async function inReceivedOrder(
  ctx: MutationCtx,
  queue: Id<"mailItems">[],
  itemId: Id<"mailItems">,
  receivedAt: number,
): Promise<Id<"mailItems">[]> {
  const items = await Promise.all(queue.map(async (id) => await ctx.db.get(id)));
  const later = items.findIndex((item) => (item?.receivedAt ?? 0) > receivedAt);
  return queue.toSpliced(later === -1 ? queue.length : later, 0, itemId);
}

async function makeWait(ctx: MutationCtx, itemId: Id<"mailItems">): Promise<void> {
  await ctx.db.patch(itemId, { state: "waiting", leaseUntil: undefined });
}

export async function waitsItsTurn(
  ctx: MutationCtx,
  item: Doc<"mailItems">,
  receivedAt: number,
  trust: Doc<"trustedSenders"> | null,
): Promise<boolean> {
  const queue = trust?.rereadQueue ?? [];
  const [head] = queue;
  if (trust === null || head === undefined || head === item._id) return false;
  if (!queue.includes(item._id)) {
    const rereadQueue = await inReceivedOrder(ctx, queue, item._id, receivedAt);
    await ctx.db.patch(trust._id, { rereadQueue });
    if (rereadQueue[0] === item._id) {
      if ((await ctx.db.get(head))?.state === "queued") await makeWait(ctx, head);
      return false;
    }
  }
  await makeWait(ctx, item._id);
  return true;
}

export async function releaseQueue(
  ctx: MutationCtx,
  queue: Id<"mailItems">[],
  now: number,
): Promise<void> {
  for (const itemId of queue) {
    const item = await ctx.db.get(itemId);
    if (item === null || item.state === "done") continue;
    if (wasJudged(item)) {
      await ctx.db.patch(itemId, { state: "done", leaseUntil: undefined });
    } else if (item.state === "waiting") {
      await requeue(ctx, item, now, { allowance: "reset", withJob: true });
    }
  }
}
