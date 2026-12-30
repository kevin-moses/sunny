import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { addEventCore, cancelEventCore } from "../calendar";
import type { EventChanges } from "../calendar";
import { loadHousehold } from "./access";
import type { Actor } from "./access";
import {
  followOutsideChange,
  noteLostDates,
  removePlanOfGoneEntry,
  tellPlannedEventGone,
} from "./movedEvent";
import { removedAnything } from "./leavePlan";
import { appointmentIdentity, similarTitles } from "./eventTitles";
import { hasEnded, offCalendarAfter } from "./offCalendar";
import { eventWithNext, liveEvents, occurrenceDates } from "./occurrences";
import { audit } from "./audit";
import { canonicalJson } from "./contentHash";
import { HOUR_MS, localDate, zonedInstant } from "./time";
import type { CalendarFeedContents, FeedAppointment, FeedItem } from "./validators";

const CALENDAR_AGENT: Actor = { kind: "agent" };
const DEAD_LINK_AFTER_MS = HOUR_MS;

type Feed = Doc<"calendarFeeds">;
type FeedLink = Doc<"calendarFeedLinks">;
type Start = Pick<FeedAppointment, "startsOn" | "startTime">;

export interface SyncCounts {
  added: number;
  changed: number;
  removed: number;
  unread: number;
}

function sameStart(a: Start, b: Start): boolean {
  return a.startsOn === b.startsOn && a.startTime === b.startTime;
}

function startsLater(start: Start, household: Doc<"households">, now: number): boolean {
  return zonedInstant(start.startsOn, start.startTime, household.timezone) > now;
}

function appointmentChanges(seen: FeedAppointment, next: FeedAppointment): EventChanges {
  return {
    ...(seen.title === next.title ? {} : { title: next.title }),
    ...(sameStart(seen, next) ? {} : { onDate: next.startsOn, startTime: next.startTime }),
    ...(seen.durationMinutes === next.durationMinutes
      ? {}
      : { durationMinutes: next.durationMinutes }),
    ...(seen.place === next.place ? {} : { place: next.place }),
  };
}

async function feedLinks(ctx: MutationCtx, feed: Feed): Promise<FeedLink[]> {
  return await ctx.db
    .query("calendarFeedLinks")
    .withIndex("by_feed", (q) => q.eq("feedId", feed._id))
    .collect();
}

async function eventLinks(ctx: MutationCtx, eventId: Id<"events">): Promise<FeedLink[]> {
  return await ctx.db
    .query("calendarFeedLinks")
    .withIndex("by_event", (q) => q.eq("eventId", eventId))
    .collect();
}

async function handOver(ctx: MutationCtx, link: FeedLink): Promise<boolean> {
  await ctx.db.delete(link._id);
  const heir = await ctx.db
    .query("calendarFeedLinks")
    .withIndex("by_event", (q) => q.eq("eventId", link.eventId))
    .first();
  if (heir && link.imported) await ctx.db.patch(heir._id, { imported: true });
  return heir !== null;
}

async function dropLink(
  ctx: MutationCtx,
  actor: Actor,
  household: Doc<"households">,
  link: FeedLink,
  now: number,
): Promise<Doc<"events"> | null> {
  if ((await handOver(ctx, link)) || !link.imported) return null;
  const event = await ctx.db.get(link.eventId);
  if (!event || event.deletedAt !== undefined) return null;
  if (event.repeatDays !== undefined || !sameStart(event, link.seen)) return null;
  if (eventWithNext(event, household.timezone, now).nextOccurrence === null) return null;
  await cancelEventCore(ctx, actor, household._id, event._id, now);
  return event;
}

export async function removeFeed(
  ctx: MutationCtx,
  actor: Actor,
  household: Doc<"households">,
  feed: Feed,
  now: number,
): Promise<number> {
  let removed = 0;
  for (const link of await feedLinks(ctx, feed)) {
    const event = await dropLink(ctx, actor, household, link, now);
    if (event === null) continue;
    removed += 1;
    await tellPlannedEventGone(ctx, household, event, null, true, now);
  }
  await ctx.db.delete(feed._id);
  return removed;
}

async function replaceDeadFeeds(
  ctx: MutationCtx,
  feed: Feed,
  household: Doc<"households">,
  isGone: (link: FeedLink) => boolean,
  drop: (link: FeedLink) => Promise<void>,
  now: number,
): Promise<void> {
  const siblings = await ctx.db
    .query("calendarFeeds")
    .withIndex("by_household_link", (q) => q.eq("householdId", household._id))
    .collect();
  const dead = siblings.filter(
    ({ _id, checking }) =>
      _id !== feed._id && checking?.cause === "link" && now - checking.since >= DEAD_LINK_AFTER_MS,
  );
  if (dead.length === 0) return;
  const keys = new Set((await feedLinks(ctx, feed)).map((link) => link.key));
  for (const old of dead) {
    const links = await feedLinks(ctx, old);
    const upcoming = links.filter((link) => startsLater(link.seen, household, now));
    const shared = upcoming.filter((link) => keys.has(link.key));
    if (shared.length === 0 || shared.length * 2 < upcoming.length) continue;
    for (const link of links) {
      if (isGone(link)) await drop(link);
      else await handOver(ctx, link);
    }
    await ctx.db.delete(old._id);
    await audit(ctx, {
      householdId: household._id,
      actor: CALENDAR_AGENT,
      action: "disconnect",
      entity: "calendarFeed",
      entityId: old._id,
      detail: { name: old.name ?? null, replacedBy: feed._id },
    });
  }
}

function covers(event: Doc<"events">, { startsOn, startTime }: Start): boolean {
  return event.startTime === startTime && occurrenceDates(event, startsOn, startsOn).length > 0;
}

async function anotherEntryHolds(
  ctx: MutationCtx,
  event: Doc<"events">,
  link: FeedLink,
): Promise<boolean> {
  if (sameStart(event, link.seen)) return false;
  return (await eventLinks(ctx, event._id)).some(
    (other) =>
      other._id !== link._id && (other.feedId === link.feedId || sameStart(event, other.seen)),
  );
}

async function canFollow(ctx: MutationCtx, link: FeedLink, item: FeedItem): Promise<boolean> {
  const event = await ctx.db.get(link.eventId);
  if (!event) return false;
  const cancelled = event.deletedAt !== undefined;
  if (event.repeatDays !== undefined && !link.imported) return !cancelled && covers(event, item);
  if (cancelled) return link.seen.startsOn === item.startsOn;
  if (sameStart(link.seen, item)) return true;
  return event.repeatDays === undefined && !(await anotherEntryHolds(ctx, event, link));
}

async function followEntry(
  ctx: MutationCtx,
  link: FeedLink,
  { key, uid, ...seen }: FeedItem,
  now: number,
): Promise<boolean> {
  const changes = appointmentChanges(link.seen, seen);
  await ctx.db.patch(link._id, { key, uid, seen });
  if (Object.keys(changes).length === 0) return false;
  const event = await ctx.db.get(link.eventId);
  if (!event || event.deletedAt !== undefined || event.repeatDays !== undefined) return false;
  const household = await loadHousehold(ctx, link.householdId);
  await followOutsideChange(
    ctx,
    "The linked calendar",
    CALENDAR_AGENT,
    household,
    event,
    changes,
    now,
  );
  return true;
}

function matchingEvent(item: FeedItem, events: Doc<"events">[]): Doc<"events"> | undefined {
  const sameTime = events.filter((event) => covers(event, item));
  const identity = appointmentIdentity(item);
  return (
    sameTime.find(({ title }) => appointmentIdentity({ ...item, title }) === identity) ??
    sameTime.find(({ title }) => similarTitles(title, item.title))
  );
}

async function linkFromAnotherFeed(
  ctx: MutationCtx,
  item: FeedItem,
  others: FeedLink[],
): Promise<FeedLink | null> {
  const identity = appointmentIdentity(item);
  const candidates = [
    ...others.filter((link) => link.key === item.key),
    ...others.filter((link) => appointmentIdentity(link.seen) === identity),
  ];
  for (const link of candidates) {
    if (await canFollow(ctx, link, item)) return link;
  }
  return null;
}

async function householdLinks(
  ctx: MutationCtx,
  householdId: Id<"households">,
): Promise<FeedLink[]> {
  return await ctx.db
    .query("calendarFeedLinks")
    .withIndex("by_household", (q) => q.eq("householdId", householdId))
    .collect();
}

async function linkableEvents(
  ctx: MutationCtx,
  householdId: Id<"households">,
): Promise<Doc<"events">[]> {
  const heldAt = new Map<Id<"events">, Start[]>();
  for (const { eventId, seen } of await householdLinks(ctx, householdId)) {
    heldAt.set(eventId, [...(heldAt.get(eventId) ?? []), seen]);
  }
  return (await liveEvents(ctx, householdId)).filter(
    (event) =>
      event.repeatDays !== undefined ||
      !(heldAt.get(event._id) ?? []).some((seen) => sameStart(event, seen)),
  );
}

async function movesOntoAnotherEvent(
  ctx: MutationCtx,
  link: FeedLink,
  item: FeedItem,
): Promise<boolean> {
  if (sameStart(link.seen, item)) return false;
  const events = await linkableEvents(ctx, link.householdId);
  const own = events.find((event) => event._id === link.eventId);
  if (own && covers(own, item)) return false;
  return matchingEvent(item, events) !== undefined;
}

async function repeatedInSunny(
  ctx: MutationCtx,
  link: FeedLink,
  item: FeedItem,
  series: Doc<"events">[],
): Promise<boolean> {
  if (!sameStart(link.seen, item) || matchingEvent(item, series) === undefined) return false;
  const own = await ctx.db.get(link.eventId);
  if (!own || own.repeatDays !== undefined) return false;
  if ((await eventLinks(ctx, own._id)).length > 1) return false;
  const addedTo = removedAnything(own) || own.label || own.notes || own.visitorName;
  return own.deletedAt !== undefined || (link.imported && sameStart(own, item) && !addedTo);
}

async function addFresh(
  ctx: MutationCtx,
  feed: Feed,
  items: FeedItem[],
  now: number,
): Promise<Pick<SyncCounts, "added" | "changed"> & { placed: FeedItem[] }> {
  const counts = { added: 0, changed: 0, placed: [] as FeedItem[] };
  if (items.length === 0) return counts;
  const { householdId } = feed;
  let others = (await householdLinks(ctx, householdId)).filter((l) => l.feedId !== feed._id);
  let candidates = await linkableEvents(ctx, householdId);
  for (const item of items) {
    const { key, uid, ...seen } = item;
    const link = { householdId, feedId: feed._id, key, uid };
    const shared = await linkFromAnotherFeed(ctx, item, others);
    if (shared !== null) {
      others = others.filter((other) => other !== shared);
      const { eventId } = shared;
      const linkId = await ctx.db.insert("calendarFeedLinks", {
        ...link,
        eventId,
        imported: false,
        seen: shared.seen,
      });
      if (await followEntry(ctx, (await ctx.db.get(linkId))!, item, now)) counts.changed += 1;
      continue;
    }
    counts.placed.push(item);
    const known = matchingEvent(item, candidates);
    if (known !== undefined) {
      if (known.repeatDays === undefined) candidates = candidates.filter((e) => e !== known);
      const eventId = known._id;
      await ctx.db.insert("calendarFeedLinks", { ...link, eventId, imported: false, seen });
      continue;
    }
    const { eventId } = await addEventCore(
      ctx,
      CALENDAR_AGENT,
      householdId,
      {
        title: item.title,
        onDate: item.startsOn,
        startTime: item.startTime,
        durationMinutes: item.durationMinutes ?? undefined,
        place: item.place ?? undefined,
      },
      now,
    );
    await ctx.db.insert("calendarFeedLinks", { ...link, eventId, imported: true, seen });
    counts.added += 1;
  }
  return counts;
}

interface Pairing {
  linked: { link: FeedLink; item: FeedItem }[];
  fresh: FeedItem[];
  missing: FeedLink[];
}

function pairUp(links: FeedLink[], items: FeedItem[]): Pairing {
  const itemKeys = new Set(items.map((item) => item.key));
  const byKey = new Map(links.map((link) => [link.key, link]));
  const byIdentity = new Map(
    links
      .filter((link) => !itemKeys.has(link.key))
      .map((link) => [appointmentIdentity(link.seen), link]),
  );
  const missing = new Set(links);
  const linked: Pairing["linked"] = [];
  const fresh: FeedItem[] = [];
  for (const item of items) {
    const link = byKey.get(item.key) ?? byIdentity.get(appointmentIdentity(item));
    if (link !== undefined && missing.delete(link)) linked.push({ link, item });
    else fresh.push(item);
  }
  return { linked, fresh, missing: [...missing] };
}

function replacementFor(event: Doc<"events">, placed: FeedItem[]): FeedItem | null {
  return (
    placed.find((item) => similarTitles(event.title, item.title)) ??
    placed.find((item) => sameStart(event, item)) ??
    null
  );
}

async function settleLeavePlans(
  ctx: MutationCtx,
  household: Doc<"households">,
  released: FeedLink[],
  placed: FeedItem[],
  through: string,
  now: number,
): Promise<void> {
  const today = localDate(now, household.timezone);
  for (const event of await liveEvents(ctx, household._id)) {
    const { startTime, repeatDays, offCalendar: before } = event;
    const datesAhead = (links: FeedLink[]) => {
      const ahead = links
        .map(({ seen }) => seen)
        .filter((seen) => covers(event, seen) && startsLater(seen, household, now));
      return [...new Set(ahead.map(({ startsOn }) => startsOn))].sort();
    };
    const left = datesAhead(released.filter(({ eventId }) => eventId === event._id));
    if (left.length === 0 && before === undefined) continue;
    const held = datesAhead(await eventLinks(ctx, event._id));
    const gone = left.filter((date) => !held.includes(date));
    const applies = before?.startTime === startTime;
    const known =
      before && (applies || gone.length === 0)
        ? before
        : { startTime, dates: [], ended: [], stillOn: [] };
    const after = offCalendarAfter(known, {
      repeatDays: repeatDays ?? [],
      gone: repeatDays === undefined ? [] : gone,
      held: known.startTime === startTime ? held : [],
      through,
      today,
    });
    const replacement = replacementFor(
      event,
      placed.filter((item) => !covers(event, item)),
    );
    const ended = after?.ended ?? [];
    const nothingLeft =
      repeatDays === undefined ||
      (held.length === 0 &&
        ended.length > 0 &&
        !ended.some(({ stillOn }) => stillOn) &&
        after?.stillOn.length === 0);
    if (gone.length > 0 && nothingLeft && removedAnything(event)) {
      await removePlanOfGoneEntry(ctx, CALENDAR_AGENT, household, event, replacement, now);
    } else if (canonicalJson(after ?? null) !== canonicalJson(before ?? null)) {
      const lost = {
        dates: gone.filter((date) => !hasEnded(ended, date)),
        ended: ended.filter((end) => gone.some((date) => hasEnded([end], date))),
      };
      await noteLostDates(ctx, CALENDAR_AGENT, household, event, after, lost, replacement, now);
    }
  }
}

export async function applySync(
  ctx: MutationCtx,
  feed: Feed,
  contents: CalendarFeedContents,
  now: number,
): Promise<SyncCounts> {
  await ctx.db.patch(feed._id, {
    name: contents.name ?? undefined,
    lastSyncedAt: now,
    checking: undefined,
  });
  const household = await loadHousehold(ctx, feed.householdId);
  const { linked, fresh, missing } = pairUp(
    await feedLinks(ctx, feed),
    contents.items.filter((item) => startsLater(item, household, now)),
  );
  const unreadUids = new Set(contents.unreadUids);
  const counts = { added: 0, changed: 0, removed: 0, unread: unreadUids.size };
  const gone: Doc<"events">[] = [];
  const released: FeedLink[] = [];
  const series = (await liveEvents(ctx, household._id)).filter((e) => e.repeatDays !== undefined);
  const drop = async (link: FeedLink): Promise<void> => {
    const event = await dropLink(ctx, CALENDAR_AGENT, household, link, now);
    if (event === null) released.push(link);
    else gone.push(event);
  };
  for (const { link, item } of linked) {
    if (
      (await movesOntoAnotherEvent(ctx, link, item)) ||
      (await repeatedInSunny(ctx, link, item, series))
    ) {
      await drop(link);
      fresh.push(item);
      continue;
    }
    if (!sameStart(link.seen, item)) released.push(link);
    if (await canFollow(ctx, link, item)) {
      if (await followEntry(ctx, link, item, now)) counts.changed += 1;
      continue;
    }
    await handOver(ctx, link);
    fresh.push(item);
  }
  const isGone = (link: FeedLink) =>
    link.seen.startsOn <= contents.through && !unreadUids.has(link.uid);
  for (const link of missing.filter(isGone)) await drop(link);
  const { added, changed, placed } = await addFresh(ctx, feed, fresh, now);
  counts.added += added;
  counts.changed += changed;
  await replaceDeadFeeds(ctx, feed, household, isGone, drop, now);
  await settleLeavePlans(ctx, household, released, placed, contents.through, now);
  counts.removed = gone.length;
  for (const event of gone) {
    await tellPlannedEventGone(ctx, household, event, replacementFor(event, placed), false, now);
  }
  if (counts.unread > 0) {
    console.warn(`Calendar feed entries that could not be read: ${counts.unread}`);
  }
  return counts;
}
