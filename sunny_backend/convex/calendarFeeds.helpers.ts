import { afterEach, beforeEach, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { EventChanges } from "./calendar";
import { liveEvents } from "./lib/occurrences";
import type { TestConvex } from "./testing.helpers";

export const LINK = "webcal://p72-caldav.icloud.com/published/2/secret-part";
export const NOW = Date.parse("2026-12-27T17:00:00Z");

export interface Entry {
  uid: string;
  start: string;
  title?: string;
  place?: string;
  rrule?: string;
  exdate?: string;
  movedFrom?: string;
}

let answer: () => Response;

function calendar(...entries: Entry[]): string {
  return [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "X-WR-CALNAME:Home",
    "BEGIN:VEVENT",
    "UID:old",
    "DTSTART:20200101T150000Z",
    "SUMMARY:Old",
    "END:VEVENT",
    ...entries.flatMap(({ uid, start, title = "Dentist", place, rrule, exdate, movedFrom }) => [
      "BEGIN:VEVENT",
      `UID:${uid}`,
      `DTSTART:${start}`,
      `SUMMARY:${title}`,
      ...(place === undefined ? [] : [`LOCATION:${place}`]),
      ...(rrule === undefined ? [] : [`RRULE:${rrule}`]),
      ...(exdate === undefined ? [] : [`EXDATE:${exdate}`]),
      ...(movedFrom === undefined ? [] : [`RECURRENCE-ID:${movedFrom}`]),
      "END:VEVENT",
    ]),
    "END:VCALENDAR",
  ].join("\r\n");
}

export function answerWith(respond: () => Response): void {
  answer = respond;
}

export function serve(...entries: Entry[]): void {
  answer = () => new Response(calendar(...entries));
}

export async function connect(
  t: TestConvex,
  householdId: Id<"households">,
  subject = "pat",
  link = LINK,
) {
  return await t.withIdentity({ subject }).action(api.calendarFeeds.connect, { householdId, link });
}

export async function onlyFeed(t: TestConvex): Promise<Doc<"calendarFeeds">> {
  return await t.run(async (ctx) => (await ctx.db.query("calendarFeeds").unique())!);
}

export async function poll(t: TestConvex) {
  return await t.action(internal.calendarFeeds.poll, { feedId: (await onlyFeed(t))._id });
}

export async function live(t: TestConvex): Promise<Doc<"events">[]> {
  return await t.run(async (ctx) => {
    const household = (await ctx.db.query("households").unique())!;
    return await liveEvents(ctx, household._id);
  });
}

export async function change(
  t: TestConvex,
  householdId: Id<"households">,
  changes: EventChanges,
): Promise<void> {
  const [event] = await live(t);
  await t
    .withIdentity({ subject: "pat" })
    .mutation(api.calendar.updateEvent, { householdId, eventId: event!._id, changes });
}

export async function notices(t: TestConvex): Promise<string[]> {
  return await t.run(async (ctx) => (await ctx.db.query("chatPosts").collect()).map((p) => p.body));
}

export const JAN_5 = { uid: "a", start: "20270105T150000Z" };

export function useFeedClock(): void {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    vi.stubEnv("CALENDAR_TOKEN_KEY", btoa("k".repeat(32)));
    vi.stubGlobal("fetch", async () => answer());
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
    vi.unstubAllGlobals();
  });
}
