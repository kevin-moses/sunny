import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import {
  action,
  internalAction,
  internalMutation,
  internalQuery,
  mutation,
  query,
} from "./_generated/server";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import {
  caregiverActor,
  EDITOR_ROLES,
  loadHousehold,
  requireCaregiverMember,
  requireCaregiverReader,
  requireEditor,
} from "./lib/access";
import { audit } from "./lib/audit";
import { postNotice } from "./lib/chatPosts";
import { pushToCaregivers } from "./lib/delivery";
import { appError, errorText } from "./lib/errors";
import { applySync, removeFeed } from "./lib/feedSync";
import type { SyncCounts } from "./lib/feedSync";
import { FeedUnavailable, fetchFeed, icloudFeedUrl, readFeed } from "./lib/icalFeed";
import { decryptSecret, encryptSecret, hmacHex } from "./lib/secretBox";
import { HOUR_MS } from "./lib/time";
import { calendarFeedContents, feedFailureCause } from "./lib/validators";
import type { FeedFailureCause } from "./lib/validators";

const TELL_AFTER_MS = 6 * HOUR_MS;
const LINK_REFUSED =
  "That is not an iCloud calendar link. Turn on Public Calendar for the calendar and copy its link.";

export interface FeedView {
  id: Id<"calendarFeeds">;
  name: string | null;
  lastSyncedAt: number;
  failing: boolean;
}

function failureNotice(cause: FeedFailureCause, calendar: string): string {
  switch (cause) {
    case "link":
      return `Sunny can't read ${calendar}, so new appointments and changes there are not reaching Sunny. Check that Public Calendar is still on for it. If it has a new link, connect that one.`;
    case "empty":
      return `${calendar} has no entries when Sunny checks it. Sunny kept the appointments it already had. If they were deleted on purpose, cancel them in Sunny too.`;
    case "other":
      return `Sunny is having trouble checking ${calendar}, so new appointments and changes there are not reaching Sunny. The problem may be in Sunny and not in the calendar.`;
  }
}

async function householdFeeds(
  ctx: QueryCtx,
  householdId: Id<"households">,
): Promise<Doc<"calendarFeeds">[]> {
  return await ctx.db
    .query("calendarFeeds")
    .withIndex("by_household_link", (q) => q.eq("householdId", householdId))
    .collect();
}

async function tellFailing(
  ctx: MutationCtx,
  household: Doc<"households">,
  feed: Doc<"calendarFeeds">,
  now: number,
): Promise<void> {
  const name = feed.name === undefined ? "" : ` "${feed.name}"`;
  const body = failureNotice(
    feed.checking?.cause ?? "other",
    `${household.seniorPreferredName}'s calendar${name}`,
  );
  await postNotice(ctx, household, body, now);
  await pushToCaregivers(ctx, household, {
    kind: "mail_escalation",
    title: `Check ${household.seniorPreferredName}'s calendar link`,
    body,
    payload: { feedId: feed._id },
  });
}

export const editorTimezone = internalQuery({
  args: { householdId: v.id("households"), userId: v.string() },
  handler: async (ctx, { householdId, userId }): Promise<string> => {
    await requireCaregiverMember(ctx, householdId, userId, EDITOR_ROLES);
    return (await loadHousehold(ctx, householdId)).timezone;
  },
});

export const connect = action({
  args: { householdId: v.id("households"), link: v.string() },
  handler: async (ctx, { householdId, link }): Promise<SyncCounts> => {
    const identity = await ctx.auth.getUserIdentity();
    if (!identity) throw appError("unauthenticated", "Sign in first");
    const userId = identity.subject;
    const timezone: string = await ctx.runQuery(internal.calendarFeeds.editorTimezone, {
      householdId,
      userId,
    });
    const url = icloudFeedUrl(link);
    if (url === null) throw appError("invalid", LINK_REFUSED);
    try {
      const contents = readFeed(await fetchFeed(url), timezone, Date.now());
      return await ctx.runMutation(internal.calendarFeeds.saveFeed, {
        householdId,
        userId,
        linkHash: await hmacHex("calendar-feed-link", url),
        link: await encryptSecret(url),
        contents,
      });
    } catch (e) {
      if (e instanceof FeedUnavailable) throw appError("invalid", `Not connected: ${e.message}.`);
      throw e;
    }
  },
});

export const saveFeed = internalMutation({
  args: {
    householdId: v.id("households"),
    userId: v.string(),
    linkHash: v.string(),
    link: v.string(),
    contents: calendarFeedContents,
  },
  handler: async (ctx, { householdId, userId, linkHash, link, contents }): Promise<SyncCounts> => {
    const member = await requireCaregiverMember(ctx, householdId, userId, EDITOR_ROLES);
    const now = Date.now();
    const feeds = await householdFeeds(ctx, householdId);
    const existing = feeds.find((feed) => feed.linkHash === linkHash);
    if (existing) return await applySync(ctx, existing, contents, now);
    const feedId = await ctx.db.insert("calendarFeeds", {
      householdId,
      linkHash,
      link,
      connectedBy: userId,
      lastSyncedAt: now,
    });
    await audit(ctx, {
      householdId,
      actor: caregiverActor(member),
      action: "connect",
      entity: "calendarFeed",
      entityId: feedId,
      detail: { name: contents.name },
    });
    return await applySync(ctx, (await ctx.db.get(feedId))!, contents, now);
  },
});

export const pollAll = internalMutation({
  args: {},
  handler: async (ctx): Promise<number> => {
    const feeds = await ctx.db.query("calendarFeeds").collect();
    for (const feed of feeds) {
      await ctx.scheduler.runAfter(0, internal.calendarFeeds.poll, { feedId: feed._id });
    }
    return feeds.length;
  },
});

export const beginCheck = internalMutation({
  args: { feedId: v.id("calendarFeeds") },
  handler: async (ctx, { feedId }): Promise<{ link: string; timezone: string } | null> => {
    const feed = await ctx.db.get(feedId);
    const household = feed && (await ctx.db.get(feed.householdId));
    if (!feed || !household) return null;
    if (household.backgroundPaused) {
      if (feed.checking) await ctx.db.patch(feedId, { checking: undefined });
      return null;
    }
    const now = Date.now();
    const checking = feed.checking ?? { since: now, told: false };
    const tell = !checking.told && now - checking.since >= TELL_AFTER_MS;
    if (tell) await tellFailing(ctx, household, feed, now);
    await ctx.db.patch(feedId, { checking: { ...checking, told: checking.told || tell } });
    return { link: feed.link, timezone: household.timezone };
  },
});

export const poll = internalAction({
  args: { feedId: v.id("calendarFeeds") },
  handler: async (ctx, { feedId }): Promise<SyncCounts | null> => {
    const start: { link: string; timezone: string } | null = await ctx.runMutation(
      internal.calendarFeeds.beginCheck,
      { feedId },
    );
    if (start === null) return null;
    try {
      const text = await fetchFeed(await decryptSecret(start.link));
      const contents = readFeed(text, start.timezone, Date.now());
      return await ctx.runMutation(internal.calendarFeeds.recordSync, { feedId, contents });
    } catch (e) {
      console.error(`Calendar feed check failed: ${errorText(e)}`);
      await ctx.runMutation(internal.calendarFeeds.recordFailure, {
        feedId,
        cause: e instanceof FeedUnavailable ? e.cause : "other",
      });
      return null;
    }
  },
});

export const recordSync = internalMutation({
  args: {
    feedId: v.id("calendarFeeds"),
    contents: calendarFeedContents,
  },
  handler: async (ctx, { feedId, contents }): Promise<SyncCounts | null> => {
    const feed = await ctx.db.get(feedId);
    return feed && (await applySync(ctx, feed, contents, Date.now()));
  },
});

export const recordFailure = internalMutation({
  args: { feedId: v.id("calendarFeeds"), cause: feedFailureCause },
  handler: async (ctx, { feedId, cause }): Promise<null> => {
    const feed = await ctx.db.get(feedId);
    if (feed?.checking) await ctx.db.patch(feedId, { checking: { ...feed.checking, cause } });
    return null;
  },
});

export const list = query({
  args: { householdId: v.id("households") },
  handler: async (ctx, { householdId }): Promise<FeedView[]> => {
    await requireCaregiverReader(ctx, householdId);
    return (await householdFeeds(ctx, householdId)).map((feed) => ({
      id: feed._id,
      name: feed.name ?? null,
      lastSyncedAt: feed.lastSyncedAt,
      failing: feed.checking?.told ?? false,
    }));
  },
});

export const disconnect = mutation({
  args: { householdId: v.id("households"), feedId: v.id("calendarFeeds") },
  handler: async (ctx, { householdId, feedId }): Promise<{ removed: number }> => {
    const actor = await requireEditor(ctx, householdId);
    const feed = await ctx.db.get(feedId);
    if (!feed || feed.householdId !== householdId) {
      throw appError("not_found", "Calendar not found");
    }
    const household = await loadHousehold(ctx, householdId);
    const removed = await removeFeed(ctx, actor, household, feed, Date.now());
    await audit(ctx, {
      householdId,
      actor,
      action: "disconnect",
      entity: "calendarFeed",
      entityId: feedId,
      detail: { name: feed.name ?? null, removed },
    });
    return { removed };
  },
});
