import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { minutes } from "./time";

const LAST_SEEN_INTERVAL_MS = minutes(5);

const DISPLAY_OFFLINE_AFTER_MS = minutes(10);

export interface DisplayStatus {
  lastCheckedAt: number | null;
  offline: boolean;
  changePending: boolean;
}

type Fetched = Pick<Doc<"displayFetches">, "displayVersion" | "checkedAt">;

export function seenLongAgo(lastSeenAt: number | null | undefined, now: number): boolean {
  return lastSeenAt == null || now - lastSeenAt > LAST_SEEN_INTERVAL_MS;
}

export async function lastFetchOf(
  ctx: QueryCtx,
  deviceId: Id<"devices">,
): Promise<Doc<"displayFetches"> | null> {
  return await ctx.db
    .query("displayFetches")
    .withIndex("by_device", (q) => q.eq("deviceId", deviceId))
    .unique();
}

export function isFetchNews(last: Fetched | null, displayVersion: string, now: number): boolean {
  return last?.displayVersion !== displayVersion || seenLongAgo(last.checkedAt, now);
}

export async function recordFetch(
  ctx: MutationCtx,
  deviceId: Id<"devices">,
  displayVersion: string,
  now: number,
): Promise<void> {
  const last = await lastFetchOf(ctx, deviceId);
  if (last === null) {
    await ctx.db.insert("displayFetches", { deviceId, displayVersion, checkedAt: now });
  } else {
    await ctx.db.patch(last._id, { displayVersion, checkedAt: now });
  }
}

export async function forgetFetch(ctx: MutationCtx, deviceId: Id<"devices">): Promise<void> {
  const last = await lastFetchOf(ctx, deviceId);
  if (last !== null) await ctx.db.delete(last._id);
}

export function displayStatus(
  lastSeenAt: number | undefined,
  last: Fetched | null,
  displayVersion: string,
  now: number,
): DisplayStatus {
  const checks = [lastSeenAt, last?.checkedAt].filter((at) => at !== undefined);
  const lastCheckedAt = checks.length === 0 ? null : Math.max(...checks);
  return {
    lastCheckedAt,
    offline: lastCheckedAt !== null && now - lastCheckedAt > DISPLAY_OFFLINE_AFTER_MS,
    changePending: last !== null && last.displayVersion !== displayVersion,
  };
}
