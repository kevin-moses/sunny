import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { canonicalJson } from "./contentHash";
import { minutes } from "./time";
import type { CarouselPage, ShownNumber } from "./validators";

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

export interface FrameFetch {
  page: CarouselPage;
  version: string;
  sentBack: boolean;
  numbers: ShownNumber[];
  bareWall: boolean;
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

type ShownPage = NonNullable<Shown[WallPage]>;

export function includesNumber(numbers: ShownNumber[], { entryId, phone }: ShownNumber): boolean {
  return numbers.some((number) => number.entryId === entryId && number.phone === phone);
}

function pageAfter(
  last: ShownPage | undefined,
  { version, sentBack, numbers }: FrameFetch,
): ShownPage | undefined {
  if (sentBack) return { version, had: numbers, mayHave: [] };
  if (last === undefined || last.version === version) return last;
  const had = last.had.filter((number) => includesNumber(numbers, number));
  const replaced = last.had.filter((number) => !includesNumber(numbers, number));
  return { had, mayHave: [...last.mayHave, ...replaced] };
}

export function shownAfter(before: Shown | null, fetched: FrameFetch): Shown | null {
  const { page, sentBack, bareWall } = fetched;
  const shown = before ?? {};
  const after: Shown =
    page === "now" || page === "know"
      ? { ...shown, [page]: pageAfter(shown[page], fetched) }
      : shown;
  if (page === "now" && sentBack && bareWall) delete after.know;
  return before !== null && canonicalJson(after) === canonicalJson(before) ? null : after;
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

function heldOnAnyPage(shown: Shown, held: (page: ShownPage) => ShownNumber[]): ShownNumber[] {
  return Object.values(shown).flatMap(held);
}

export interface NumberProof {
  had: boolean;
  mayHaveHad: boolean;
}

export function proofOf(shown: Shown, number: ShownNumber): NumberProof {
  const had = includesNumber(
    heldOnAnyPage(shown, (page) => page.had),
    number,
  );
  const mayHave = heldOnAnyPage(shown, (page) => page.mayHave);
  return { had, mayHaveHad: had || includesNumber(mayHave, number) };
}
