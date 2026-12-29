import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { minutes } from "./time";
import type { CarouselPage } from "./validators";

const LAST_SEEN_INTERVAL_MS = minutes(5);

const DISPLAY_OFFLINE_AFTER_MS = minutes(10);

export type WallPage = keyof Doc<"displayFetches">["shown"];

export type PageVersions = Record<WallPage, string>;

export type Shown = Doc<"displayFetches">["shown"];

export type DisplayReport =
  | { kind: "none" }
  | { kind: "never_fetched"; lastCheckedAt: number | null }
  | { kind: "offline"; lastCheckedAt: number; hasLatest: boolean }
  | { kind: "change_pending"; lastCheckedAt: number }
  | { kind: "up_to_date"; lastCheckedAt: number };

export function hasLatest(display: DisplayReport): boolean {
  return display.kind === "up_to_date" || (display.kind === "offline" && display.hasLatest);
}

export interface FrameFetch {
  page: CarouselPage;
  version: string;
  sentBack: boolean;
  at: number;
}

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

export function shownAfter(
  before: Shown | null,
  { page, version, sentBack, at }: FrameFetch,
): Shown | null {
  const shown = before ?? {};
  const unchanged = before === null ? shown : null;
  if (page === "today") return unchanged;
  const last = shown[page];
  if (last?.version === version) return unchanged;
  if (sentBack) return { ...shown, [page]: { provenAt: at, version } };
  if (last?.version === undefined) return unchanged;
  return { ...shown, [page]: { provenAt: last.provenAt } };
}

export async function recordShown(
  ctx: MutationCtx,
  deviceId: Id<"devices">,
  shown: Shown,
): Promise<void> {
  const last = await lastFetchOf(ctx, deviceId);
  if (last === null) await ctx.db.insert("displayFetches", { deviceId, shown });
  else await ctx.db.patch(last._id, { shown });
}

export async function forgetFetch(ctx: MutationCtx, deviceId: Id<"devices">): Promise<void> {
  const last = await lastFetchOf(ctx, deviceId);
  if (last !== null) await ctx.db.delete(last._id);
}

export function displayReport(
  lastSeenAt: number | undefined,
  shown: Shown | null,
  latest: Partial<PageVersions>,
  now: number,
): DisplayReport {
  if (shown === null || lastSeenAt === undefined) {
    return { kind: "never_fetched", lastCheckedAt: lastSeenAt ?? null };
  }
  const pages = Object.keys(latest) as WallPage[];
  const hasLatest = pages.every((page) => shown[page]?.version === latest[page]);
  if (now - lastSeenAt > DISPLAY_OFFLINE_AFTER_MS) {
    return { kind: "offline", lastCheckedAt: lastSeenAt, hasLatest };
  }
  return { kind: hasLatest ? "up_to_date" : "change_pending", lastCheckedAt: lastSeenAt };
}
