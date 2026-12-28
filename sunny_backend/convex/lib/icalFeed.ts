import ICAL from "ical.js";
import { MAX_EVENT_MINUTES, MAX_EVENT_PLACE, MAX_EVENT_TITLE } from "./eventLimits";
import { appointmentIdentity } from "./eventTitles";
import { timedFetch } from "./http";
import type { TimedResponse } from "./http";
import { clip, oneLine } from "./text";
import { addDays, dayRange, localDate, localTime, minutes, zonedInstant } from "./time";
import type { CalendarFeedContents, FeedFailureCause, FeedItem } from "./validators";

const FEED_HORIZON_DAYS = 90;

const MAX_FEED_CHARS = 1_500_000;
const MAX_UPCOMING = 200;
const MAX_REPEATS_READ = 20_000;
const PAST_DAYS_READ = 31;
const UNTITLED = "Appointment";
const ICLOUD_HOST = /^[a-z0-9-]+\.icloud\.com$/;
const PUBLISHED_PATH = "/published/";
const FETCH_TIMEOUT_MS = 20_000;

export class FeedUnavailable extends Error {
  constructor(
    message: string,
    readonly cause: FeedFailureCause,
  ) {
    super(message);
    this.name = "FeedUnavailable";
  }
}

export function icloudFeedUrl(link: string): string | null {
  let url: URL;
  try {
    url = new URL(link.trim().replace(/^webcal:/i, "https:"));
  } catch {
    return null;
  }
  const accepted =
    url.protocol === "https:" &&
    ICLOUD_HOST.test(url.hostname) &&
    url.port === "" &&
    url.username === "" &&
    url.password === "" &&
    url.pathname.startsWith(PUBLISHED_PATH);
  return accepted ? url.href : null;
}

export async function fetchFeed(url: string): Promise<string> {
  let response: TimedResponse;
  try {
    response = await timedFetch(url, {}, FETCH_TIMEOUT_MS);
  } catch {
    throw new FeedUnavailable("the calendar link did not answer", "link");
  }
  if (!response.ok)
    throw new FeedUnavailable(`the calendar link answered ${response.status}`, "link");
  if (response.text.length > MAX_FEED_CHARS) {
    throw new FeedUnavailable("the calendar is too large", "other");
  }
  return response.text;
}

function parseCalendar(text: string): ICAL.Component {
  try {
    const calendar = new ICAL.Component(ICAL.parse(text) as unknown[]);
    if (calendar.name === "vcalendar") return calendar;
  } catch {
    throw new FeedUnavailable("the calendar could not be read", "other");
  }
  throw new FeedUnavailable("the link is not a calendar", "link");
}

function instantOf(time: ICAL.Time, timezone: string): number {
  if (time.zone !== ICAL.Timezone.localTimezone) return time.toUnixTime() * 1000;
  const [date = "", clock = ""] = time.toString().split("T");
  return zonedInstant(date, clock.slice(0, 5) || "00:00", timezone);
}

function cleanText(value: string | null, limit: number): string {
  return clip(oneLine(value ?? ""), limit);
}

function durationOf(start: number, end: number): number | null {
  const length = Math.round((end - start) / minutes(1));
  return length >= 1 && length <= MAX_EVENT_MINUTES ? length : null;
}

interface Span {
  start: ICAL.Time;
  end: ICAL.Time;
}

function feedItem(event: ICAL.Event, key: string, span: Span, timezone: string): FeedItem | null {
  if (span.start.isDate) return null;
  if (event.component.getFirstPropertyValue("status") === "CANCELLED") return null;
  const start = instantOf(span.start, timezone);
  return {
    key,
    uid: event.uid,
    title: cleanText(event.summary, MAX_EVENT_TITLE) || UNTITLED,
    startsOn: localDate(start, timezone),
    startTime: localTime(start, timezone),
    durationMinutes: durationOf(start, instantOf(span.end, timezone)),
    place: cleanText(event.location, MAX_EVENT_PLACE) || null,
  };
}

function originalDate(time: ICAL.Time, timezone: string): string {
  return time.isDate ? time.toString() : localDate(instantOf(time, timezone), timezone);
}

interface Window {
  start: number;
  end: number;
}

interface RepeatDate {
  original: ICAL.Time;
  item: FeedItem | null;
}

function repeatKey(event: ICAL.Event, original: ICAL.Time, timezone: string): string {
  return `${event.uid}/${originalDate(original, timezone)}`;
}

function regularDates(event: ICAL.Event, timezone: string, { start, end }: Window): RepeatDate[] {
  const found: RepeatDate[] = [];
  const dates = event.iterator();
  for (let read = 0; read < MAX_REPEATS_READ; read += 1) {
    const date = dates.next() as ICAL.Time | undefined | null;
    if (!date) return found;
    const instant = instantOf(date, timezone);
    if (instant >= end) return found;
    if (instant < start) continue;
    const { item, startDate, endDate, recurrenceId } = event.getOccurrenceDetails(date);
    const key = repeatKey(event, recurrenceId, timezone);
    found.push({
      original: recurrenceId,
      item: feedItem(item, key, { start: startDate, end: endDate }, timezone),
    });
  }
  throw new FeedUnavailable("an event repeats too often to read", "other");
}

function withoutReplaced(
  dates: RepeatDate[],
  replacements: RepeatDate[],
  timezone: string,
): RepeatDate[] {
  const replaced = new Set<RepeatDate>();
  for (const { original } of replacements) {
    const sameDate = dates.filter(
      (date) => originalDate(date.original, timezone) === originalDate(original, timezone),
    );
    const sameInstant = sameDate.find(
      (date) => instantOf(date.original, timezone) === instantOf(original, timezone),
    );
    const match = sameInstant ?? (sameDate.length === 1 ? sameDate[0] : undefined);
    if (match !== undefined) replaced.add(match);
  }
  return dates.filter((date) => !replaced.has(date));
}

function assertZonesDefined(component: ICAL.Component): void {
  for (const name of ["dtstart", "dtend", "recurrence-id"]) {
    const property = component.getFirstProperty(name);
    if (!property?.getParameter("tzid")) continue;
    const time = property.getFirstValue() as ICAL.Time;
    if (!time.isDate && time.zone === ICAL.Timezone.localTimezone) {
      throw new Error("An entry names a time zone that the calendar does not define");
    }
  }
}

function spanOf(event: ICAL.Event): Span {
  return { start: event.startDate, end: event.endDate };
}

function entryItems(entry: ICAL.Component[], timezone: string, window: Window): FeedItem[] {
  entry.forEach(assertZonesDefined);
  const isException = (component: ICAL.Component) => component.hasProperty("recurrence-id");
  const exceptions = entry.filter(isException);
  const replacements = exceptions.map((component): RepeatDate => {
    const event = new ICAL.Event(component, { exceptions: [] });
    const original = event.recurrenceId;
    const key = repeatKey(event, original, timezone);
    return { original, item: feedItem(event, key, spanOf(event), timezone) };
  });
  const regular = entry
    .filter((component) => !isException(component))
    .flatMap((component) => {
      const event = new ICAL.Event(component, { strictExceptions: true, exceptions });
      if (!event.isRecurring()) return [feedItem(event, event.uid, spanOf(event), timezone)];
      return withoutReplaced(regularDates(event, timezone, window), replacements, timezone).map(
        ({ item }) => item,
      );
    });
  return [...regular, ...replacements.map(({ item }) => item)].filter((item) => item !== null);
}

function entriesByUid(calendar: ICAL.Component): Map<string, ICAL.Component[]> {
  const entries = new Map<string, ICAL.Component[]>();
  for (const component of calendar.getAllSubcomponents("vevent")) {
    const uid = component.getFirstPropertyValue("uid");
    if (typeof uid !== "string" || uid === "") continue;
    entries.set(uid, [...(entries.get(uid) ?? []), component]);
  }
  return entries;
}

function withDistinctKeys(items: FeedItem[]): FeedItem[] {
  const uses = new Map<string, number>();
  for (const { key } of items) uses.set(key, (uses.get(key) ?? 0) + 1);
  return items.map((item) =>
    uses.get(item.key) === 1 ? item : { ...item, key: `${item.key}/${appointmentIdentity(item)}` },
  );
}

function inOrder(items: FeedItem[]): FeedItem[] {
  const position = (item: FeedItem) => `${item.startsOn} ${item.startTime} ${item.key}`;
  return [...items].sort((a, b) => (position(a) < position(b) ? -1 : 1));
}

function withoutCopies(items: FeedItem[]): FeedItem[] {
  const found = new Set<string>();
  return items.filter((item) => {
    const identity = appointmentIdentity(item);
    if (found.has(identity)) return false;
    found.add(identity);
    return true;
  });
}

function nearest(items: FeedItem[], lastDay: string): { items: FeedItem[]; through: string } {
  const firstLeftOut = items[MAX_UPCOMING];
  if (firstLeftOut === undefined) return { items, through: lastDay };
  return {
    items: items.filter((item) => item.startsOn < firstLeftOut.startsOn),
    through: addDays(firstLeftOut.startsOn, -1),
  };
}

export function readFeed(text: string, timezone: string, now: number): CalendarFeedContents {
  const calendar = parseCalendar(text);
  const entries = entriesByUid(calendar);
  if (entries.size === 0) throw new FeedUnavailable("the calendar is empty", "empty");
  const today = localDate(now, timezone);
  const lastDay = addDays(today, FEED_HORIZON_DAYS);
  const window = {
    start: dayRange(addDays(today, -PAST_DAYS_READ), timezone).start,
    end: dayRange(lastDay, timezone).end,
  };
  const read: FeedItem[] = [];
  const unreadUids: string[] = [];
  for (const [uid, entry] of entries) {
    try {
      read.push(
        ...entryItems(entry, timezone, window).filter(
          (item) => item.startsOn >= today && item.startsOn <= lastDay,
        ),
      );
    } catch {
      unreadUids.push(uid);
    }
  }
  const upcoming = withoutCopies(inOrder(withDistinctKeys(read)));
  const name = calendar.getFirstPropertyValue("x-wr-calname");
  return {
    name: typeof name === "string" ? cleanText(name, MAX_EVENT_TITLE) || null : null,
    ...nearest(upcoming, lastDay),
    unreadUids,
  };
}
