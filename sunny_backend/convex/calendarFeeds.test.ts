import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { liveEvents } from "./lib/occurrences";
import { HOUR_MS, MINUTE_MS } from "./lib/time";
import { createFamilyHousehold, insertEvent, makeBackend } from "./testing.helpers";
import type { TestConvex } from "./testing.helpers";

const LINK = "webcal://p72-caldav.icloud.com/published/2/secret-part";
const NOW = Date.parse("2026-12-27T17:00:00Z");
const SIX_HOURS_LATER = 6 * HOUR_MS + MINUTE_MS;

interface Entry {
  uid: string;
  start: string;
  title?: string;
  place?: string;
  rrule?: string;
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
    ...entries.flatMap(({ uid, start, title = "Dentist", place, rrule }) => [
      "BEGIN:VEVENT",
      `UID:${uid}`,
      `DTSTART:${start}`,
      `SUMMARY:${title}`,
      ...(place === undefined ? [] : [`LOCATION:${place}`]),
      ...(rrule === undefined ? [] : [`RRULE:${rrule}`]),
      "END:VEVENT",
    ]),
    "END:VCALENDAR",
  ].join("\r\n");
}

function serve(...entries: Entry[]): void {
  answer = () => new Response(calendar(...entries));
}

async function connect(t: TestConvex, householdId: Id<"households">, subject = "pat", link = LINK) {
  return await t.withIdentity({ subject }).action(api.calendarFeeds.connect, { householdId, link });
}

async function onlyFeed(t: TestConvex): Promise<Doc<"calendarFeeds">> {
  return await t.run(async (ctx) => (await ctx.db.query("calendarFeeds").unique())!);
}

async function poll(t: TestConvex) {
  return await t.action(internal.calendarFeeds.poll, { feedId: (await onlyFeed(t))._id });
}

async function live(t: TestConvex): Promise<Doc<"events">[]> {
  return await t.run(async (ctx) => {
    const household = (await ctx.db.query("households").unique())!;
    return await liveEvents(ctx, household._id);
  });
}

async function change(
  t: TestConvex,
  householdId: Id<"households">,
  changes: {
    onDate?: string;
    startTime?: string;
    repeatDays?: number[];
    repeatUntil?: string;
    notes?: string;
    leaveAt?: string;
    driver?: string;
  },
): Promise<void> {
  const [event] = await live(t);
  await t
    .withIdentity({ subject: "pat" })
    .mutation(api.calendar.updateEvent, { householdId, eventId: event!._id, changes });
}

const JAN_5 = { uid: "a", start: "20270105T150000Z" };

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

describe("calendar feeds", () => {
  it("imports upcoming appointments and stores the link encrypted", async () => {
    const t = makeBackend();
    const householdId = await createFamilyHousehold(t);
    serve({ ...JAN_5, place: "12 Main St" });
    expect(await connect(t, householdId)).toEqual({ added: 1, changed: 0, removed: 0, unread: 0 });
    expect(await live(t)).toMatchObject([
      { title: "Dentist", startsOn: "2027-01-05", startTime: "10:00", place: "12 Main St" },
    ]);
    expect(JSON.stringify(await onlyFeed(t))).not.toContain("secret-part");
    const listed = await t
      .withIdentity({ subject: "val" })
      .query(api.calendarFeeds.list, { householdId });
    expect(listed).toMatchObject([{ name: "Home", failing: false }]);
  });

  it("changes nothing when the calendar has not changed", async () => {
    const t = makeBackend();
    const householdId = await createFamilyHousehold(t);
    serve(JAN_5);
    await connect(t, householdId);
    expect(await poll(t)).toEqual({ added: 0, changed: 0, removed: 0, unread: 0 });
    expect(await connect(t, householdId)).toEqual({ added: 0, changed: 0, removed: 0, unread: 0 });
    expect(await live(t)).toHaveLength(1);
  });

  it("carries over moves and cancellations", async () => {
    const t = makeBackend();
    const householdId = await createFamilyHousehold(t);
    serve(JAN_5, { uid: "b", start: "20270106T150000Z", title: "Lunch" });
    await connect(t, householdId);
    serve({ uid: "a", start: "20270107T160000Z" });
    expect(await poll(t)).toEqual({ added: 0, changed: 1, removed: 1, unread: 0 });
    expect(await live(t)).toMatchObject([{ startsOn: "2027-01-07", startTime: "11:00" }]);
  });

  it("removes the leave plan when the calendar moves the date, and tells the caregivers", async () => {
    const t = makeBackend();
    const householdId = await createFamilyHousehold(t);
    serve({ ...JAN_5, place: "Leave at 9:15, Sarah drives" });
    await connect(t, householdId);
    expect((await live(t))[0]).not.toHaveProperty("leaveAt");
    expect((await live(t))[0]).not.toHaveProperty("driver");
    await change(t, householdId, { leaveAt: "09:15", driver: "Sarah" });
    const notices = async () =>
      await t.run(async (ctx) => (await ctx.db.query("chatPosts").collect()).map((p) => p.body));
    serve({ uid: "a", start: "20270106T150000Z" });
    await poll(t);
    const [event] = await live(t);
    expect(event).toMatchObject({ startsOn: "2027-01-06", startTime: "10:00" });
    expect([event!.leaveAt, event!.driver]).toEqual([undefined, undefined]);
    expect(await notices()).toEqual([
      expect.stringContaining("Sunny removed the old plan for leaving (leave at 9:15 AM)"),
    ]);
  });

  describe("an appointment with a leave plan that leaves the calendar", () => {
    const PLANNED = { ...JAN_5, title: "Eye exam", place: "45 Main Street" };
    const GONE =
      'The linked calendar no longer has "Eye exam", planned for Tuesday, January 5 at 10:00 AM.';
    const PLAN =
      "Sunny removed the plan for leaving (leave at 9:15 AM) too. If this appointment is still on, tell Sunny again when to leave.";

    async function planned() {
      const t = makeBackend();
      const householdId = await createFamilyHousehold(t);
      serve(PLANNED);
      await connect(t, householdId);
      await change(t, householdId, { leaveAt: "09:15", driver: "Sarah" });
      const notices = async () =>
        await t.run(async (ctx) => (await ctx.db.query("chatPosts").collect()).map((p) => p.body));
      return { t, householdId, notices };
    }

    it("is told once, and a new entry later does not bring the plan back", async () => {
      const { t, notices } = await planned();
      serve();
      await poll(t);
      expect(await live(t)).toEqual([]);
      serve({ ...PLANNED, uid: "b" });
      await poll(t);
      await poll(t);
      expect(await notices()).toEqual([`${GONE}\n${PLAN}`]);
      const [event] = await live(t);
      expect(event).toMatchObject({ title: "Eye exam", startTime: "10:00" });
      expect([event!.leaveAt, event!.driver]).toEqual([undefined, undefined]);
    });

    it.each([
      [
        "at another time",
        { ...PLANNED, uid: "b", start: "20270105T190000Z" },
        "Tuesday, January 5 at 2:00 PM",
      ],
      [
        "with another title",
        { ...PLANNED, uid: "b", title: "Ophthalmology" },
        "Tuesday, January 5 at 10:00 AM",
      ],
    ])("is told once when it was made again %s", async (_, entry, start) => {
      const { t, notices } = await planned();
      serve(entry);
      await poll(t);
      await poll(t);
      expect(await notices()).toEqual([
        `${GONE} It has a similar entry on ${start}, which you can see in the app.\n${PLAN}`,
      ]);
      const events = await live(t);
      expect(events).toHaveLength(1);
      expect(events[0]!.leaveAt).toBeUndefined();
    });

    it("keeps the plan when only the case or punctuation changed", async () => {
      const { t, notices } = await planned();
      serve({ ...PLANNED, title: "Eye  Exam.", place: "45 main street," });
      await poll(t);
      expect(await live(t)).toMatchObject([{ leaveAt: "09:15", driver: "Sarah" }]);
      expect(await notices()).toEqual([]);
    });

    it("is told when a caregiver disconnects the calendar", async () => {
      const { t, householdId, notices } = await planned();
      await t
        .withIdentity({ subject: "max" })
        .mutation(api.calendarFeeds.disconnect, { householdId, feedId: (await onlyFeed(t))._id });
      expect(await notices()).toEqual([
        `The linked calendar was disconnected, so Sunny removed "Eye exam", planned for Tuesday, January 5 at 10:00 AM.\n${PLAN}`,
      ]);
    });
  });

  it("says nothing in the chat when an appointment without a leave plan goes away", async () => {
    const t = makeBackend();
    const householdId = await createFamilyHousehold(t);
    serve(JAN_5);
    await connect(t, householdId);
    serve();
    expect(await poll(t)).toMatchObject({ removed: 1 });
    expect(await t.run(async (ctx) => await ctx.db.query("chatPosts").collect())).toEqual([]);
  });

  it("keeps edits and cancellations made in Sunny until the calendar changes", async () => {
    const t = makeBackend();
    const householdId = await createFamilyHousehold(t);
    const lunch = { uid: "b", start: "20270106T150000Z", title: "Lunch" };
    serve(JAN_5, lunch);
    await connect(t, householdId);
    const [dentist, meal] = await live(t);
    const pat = t.withIdentity({ subject: "pat" });
    await pat.mutation(api.calendar.updateEvent, {
      householdId,
      eventId: dentist!._id,
      changes: { startTime: "09:00", label: "Teeth" },
    });
    await pat.mutation(api.calendar.cancelEvent, { householdId, eventId: meal!._id });
    await poll(t);
    expect(await live(t)).toMatchObject([{ startTime: "09:00", label: "Teeth" }]);
    serve({ uid: "a", start: "20270105T170000Z" }, { ...lunch, title: "Late lunch" });
    await poll(t);
    expect(await live(t)).toMatchObject([{ startTime: "12:00", label: "Teeth" }]);
  });

  it("does not add an appointment that Sunny already has, or cancel it later", async () => {
    const t = makeBackend();
    const householdId = await createFamilyHousehold(t);
    await insertEvent(t, householdId, {
      title: "dentist",
      startsOn: "2027-01-05",
      startTime: "10:00",
    });
    serve(JAN_5, { uid: "b", start: "20270105T150000Z", title: "Ride" });
    expect(await connect(t, householdId)).toMatchObject({ added: 1 });
    serve();
    expect(await poll(t)).toMatchObject({ removed: 1 });
    expect(await live(t)).toMatchObject([{ title: "dentist" }]);
  });

  it("recognizes an appointment that Sunny has under a similar title", async () => {
    const t = makeBackend();
    const householdId = await createFamilyHousehold(t);
    await insertEvent(t, householdId, {
      title: "Eye exam",
      startsOn: "2027-01-05",
      startTime: "10:00",
    });
    serve({ ...JAN_5, title: "Eye exam with Dr. Rao" }, { ...JAN_5, uid: "b", title: "Lunch" });
    expect(await connect(t, householdId)).toMatchObject({ added: 1 });
    expect((await live(t)).map((e) => e.title)).toEqual(["Eye exam", "Lunch"]);
  });

  it("keeps an appointment moved later in Sunny after its calendar time passes", async () => {
    const t = makeBackend();
    const householdId = await createFamilyHousehold(t);
    serve(JAN_5);
    await connect(t, householdId);
    const [event] = await live(t);
    await t.withIdentity({ subject: "pat" }).mutation(api.calendar.updateEvent, {
      householdId,
      eventId: event!._id,
      changes: { startTime: "14:00" },
    });
    vi.setSystemTime(Date.parse("2027-01-05T15:30:00Z"));
    expect(await poll(t)).toEqual({ added: 0, changed: 0, removed: 0, unread: 0 });
    expect(await live(t)).toMatchObject([{ startTime: "14:00" }]);
  });

  it("keeps Sunny's event when the calendar entry is deleted and made again", async () => {
    const t = makeBackend();
    const householdId = await createFamilyHousehold(t);
    const eventId = await insertEvent(t, householdId, {
      title: "Dentist",
      startsOn: "2027-01-05",
      startTime: "10:00",
      notes: "Bring the forms",
    });
    serve(JAN_5);
    await connect(t, householdId);
    serve({ ...JAN_5, uid: "again", place: "12 Main St" });
    expect(await poll(t)).toEqual({ added: 0, changed: 1, removed: 0, unread: 0 });
    expect(await live(t)).toMatchObject([
      { _id: eventId, notes: "Bring the forms", place: "12 Main St" },
    ]);
  });

  it("moves a repeating series in place and keeps a date cancelled in Sunny cancelled", async () => {
    const t = makeBackend();
    const householdId = await createFamilyHousehold(t);
    const series = { uid: "s", title: "Physio", rrule: "FREQ=WEEKLY;COUNT=3" };
    serve({ ...series, start: "20270105T150000Z" });
    expect(await connect(t, householdId)).toMatchObject({ added: 3 });
    const [first] = await live(t);
    await t
      .withIdentity({ subject: "pat" })
      .mutation(api.calendar.cancelEvent, { householdId, eventId: first!._id });
    serve({ ...series, start: "20270105T153000Z" });
    expect(await poll(t)).toEqual({ added: 0, changed: 2, removed: 0, unread: 0 });
    expect((await live(t)).map((e) => [e.startsOn, e.startTime])).toEqual([
      ["2027-01-12", "10:30"],
      ["2027-01-19", "10:30"],
    ]);
  });

  it("keeps an appointment whose entry can no longer be read", async () => {
    const t = makeBackend();
    const householdId = await createFamilyHousehold(t);
    serve(JAN_5);
    await connect(t, householdId);
    serve({ uid: "a", start: "garbage" }, { ...JAN_5, uid: "b", title: "Lunch" });
    expect(await poll(t)).toEqual({ added: 1, changed: 0, removed: 0, unread: 1 });
    expect(await live(t)).toHaveLength(2);
  });

  it("does not grow when two entries share an id", async () => {
    const t = makeBackend();
    const householdId = await createFamilyHousehold(t);
    serve(JAN_5, { uid: "a", start: "20270106T150000Z" });
    expect(await connect(t, householdId)).toMatchObject({ added: 2 });
    expect(await poll(t)).toEqual({ added: 0, changed: 0, removed: 0, unread: 0 });
    serve({ uid: "a", start: "20270106T150000Z" }, JAN_5);
    expect(await poll(t)).toMatchObject({ added: 0, removed: 0 });
    expect(await live(t)).toHaveLength(2);
  });

  it("refreshes the senior's widgets when an appointment is added", async () => {
    const t = makeBackend();
    const householdId = await createFamilyHousehold(t);
    await t.run(async (ctx) => {
      const phone = (await ctx.db.query("devices").first())!;
      await ctx.db.insert("phonePush", { deviceId: phone._id });
    });
    serve(JAN_5);
    await connect(t, householdId);
    const push = await t.run(async (ctx) => await ctx.db.query("phonePush").first());
    expect(push!.widgetRefresh).toBeDefined();
  });

  it("leaves an appointment that has started alone", async () => {
    const t = makeBackend();
    const householdId = await createFamilyHousehold(t);
    serve(JAN_5);
    await connect(t, householdId);
    vi.setSystemTime(Date.parse("2027-01-05T15:30:00Z"));
    expect(await poll(t)).toEqual({ added: 0, changed: 0, removed: 0, unread: 0 });
    expect(await live(t)).toHaveLength(1);
  });

  it("removes nothing when the link fails, and tells caregivers once after 6 hours", async () => {
    const t = makeBackend();
    const householdId = await createFamilyHousehold(t);
    serve(JAN_5);
    await connect(t, householdId);
    await t.run(async (ctx) => {
      for (const userId of ["max", "pat", "val"]) {
        await ctx.db.insert("pushTokens", { userId, token: `tok-${userId}` });
      }
    });
    const posts = async () =>
      await t.run(async (ctx) => (await ctx.db.query("chatPosts").collect()).map((p) => p.body));
    answer = () => new Response("gone", { status: 404 });
    await poll(t);
    expect(await posts()).toEqual([]);
    vi.setSystemTime(NOW + SIX_HOURS_LATER);
    await poll(t);
    await poll(t);
    expect(await posts()).toEqual([
      expect.stringContaining(`Sunny can't read Mom's calendar "Home"`),
    ]);
    expect(await live(t)).toHaveLength(1);
    expect(await onlyFeed(t)).toHaveProperty("checking");
    const pushes = await t.run(async (ctx) => await ctx.db.query("notificationOutbox").collect());
    expect(pushes.map((p) => p.recipientUserId).sort()).toEqual(["max", "pat", "val"]);
    serve(JAN_5);
    await poll(t);
    expect(await onlyFeed(t)).not.toHaveProperty("checking");
  });

  it("says so when the calendar is empty or the fault is not the link", async () => {
    const t = makeBackend();
    const householdId = await createFamilyHousehold(t);
    serve(JAN_5);
    await connect(t, householdId);
    const noticeAfter = async (respond: () => Response) => {
      answer = respond;
      await poll(t);
      vi.setSystemTime(Date.now() + SIX_HOURS_LATER);
      await poll(t);
      return await t.run(
        async (ctx) => (await ctx.db.query("chatPosts").order("desc").first())!.body,
      );
    };
    expect(
      await noticeAfter(() => new Response("BEGIN:VCALENDAR\r\nVERSION:2.0\r\nEND:VCALENDAR")),
    ).toContain("has no entries");
    serve(JAN_5);
    await poll(t);
    expect(await noticeAfter(() => new Response("BEGIN:VCALENDAR\r\nBAD"))).toContain(
      "The problem may be in Sunny",
    );
    expect(await live(t)).toHaveLength(1);
  });

  it("tells caregivers when checks die without reporting a failure", async () => {
    const t = makeBackend();
    const householdId = await createFamilyHousehold(t);
    serve(JAN_5);
    await connect(t, householdId);
    const feedId = (await onlyFeed(t))._id;
    await t.mutation(internal.calendarFeeds.beginCheck, { feedId });
    vi.setSystemTime(NOW + SIX_HOURS_LATER);
    await t.mutation(internal.calendarFeeds.beginCheck, { feedId });
    expect(await t.run(async (ctx) => await ctx.db.query("chatPosts").collect())).toHaveLength(1);
  });

  it("keeps an appointment moved in Sunny when its old calendar entry is deleted", async () => {
    const t = makeBackend();
    const householdId = await createFamilyHousehold(t);
    serve(JAN_5);
    await connect(t, householdId);
    await change(t, householdId, { onDate: "2027-01-12", startTime: "14:00" });
    serve();
    expect(await poll(t)).toMatchObject({ removed: 0 });
    expect(await live(t)).toMatchObject([{ startsOn: "2027-01-12", startTime: "14:00" }]);
  });

  it("keeps a repeat made in Sunny and adds the date its entry moves to", async () => {
    const t = makeBackend();
    const householdId = await createFamilyHousehold(t);
    serve(JAN_5);
    await connect(t, householdId);
    await change(t, householdId, { repeatDays: [2] });
    serve({ ...JAN_5, start: "20270107T150000Z" });
    expect(await poll(t)).toMatchObject({ added: 1, removed: 0 });
    serve();
    expect(await poll(t)).toMatchObject({ removed: 1 });
    expect(await live(t)).toMatchObject([{ startsOn: "2027-01-05", repeatDays: [2] }]);
  });

  it("adds a cancelled appointment again only when its entry moves to another day", async () => {
    const t = makeBackend();
    const householdId = await createFamilyHousehold(t);
    serve(JAN_5);
    await connect(t, householdId);
    const [event] = await live(t);
    await t
      .withIdentity({ subject: "pat" })
      .mutation(api.calendar.cancelEvent, { householdId, eventId: event!._id });
    serve({ ...JAN_5, start: "20270105T170000Z" });
    expect(await poll(t)).toMatchObject({ added: 0 });
    expect(await live(t)).toEqual([]);
    serve({ ...JAN_5, start: "20270120T160000Z" });
    expect(await poll(t)).toMatchObject({ added: 1 });
    expect(await poll(t)).toMatchObject({ added: 0 });
    expect(await live(t)).toMatchObject([{ startsOn: "2027-01-20", startTime: "11:00" }]);
  });

  it("moves to a new link without copies, and keeps edits and cancellations", async () => {
    const t = makeBackend();
    const householdId = await createFamilyHousehold(t);
    const lunch = { uid: "b", start: "20270106T170000Z", title: "Lunch" };
    serve(JAN_5, lunch);
    await connect(t, householdId);
    await change(t, householdId, { onDate: "2027-01-12", notes: "Bring the forms" });
    const cancelled = (await live(t)).find((event) => event.title === "Lunch")!;
    await t
      .withIdentity({ subject: "pat" })
      .mutation(api.calendar.cancelEvent, { householdId, eventId: cancelled._id });
    answer = () => new Response("gone", { status: 404 });
    await poll(t);
    vi.setSystemTime(NOW + SIX_HOURS_LATER);
    await poll(t);
    serve(JAN_5, lunch);
    expect(await connect(t, householdId, "pat", `${LINK}-new`)).toMatchObject({ added: 0 });
    expect(await live(t)).toMatchObject([{ startsOn: "2027-01-12", notes: "Bring the forms" }]);
    expect(await onlyFeed(t)).not.toHaveProperty("checking");
    serve(lunch, { ...JAN_5, start: "20270113T150000Z" });
    await poll(t);
    serve(lunch);
    expect(await poll(t)).toMatchObject({ removed: 1 });
  });

  it("lets a new link replace one that died earlier the same day", async () => {
    const t = makeBackend();
    const householdId = await createFamilyHousehold(t);
    const eye = { uid: "b", start: "20270106T170000Z", title: "Eye exam" };
    serve(JAN_5, eye);
    await connect(t, householdId);
    const old = (await onlyFeed(t))._id;
    await connect(t, householdId, "pat", `${LINK}-new`);
    const pollOne = async (feedId: Id<"calendarFeeds">) =>
      await t.action(internal.calendarFeeds.poll, { feedId });
    const fresh = await t.run(
      async (ctx) => (await ctx.db.query("calendarFeeds").order("desc").first())!._id,
    );
    answer = () => new Response("gone", { status: 404 });
    await pollOne(old);
    serve(eye);
    expect(await pollOne(fresh)).toMatchObject({ removed: 0 });
    vi.setSystemTime(NOW + HOUR_MS + MINUTE_MS);
    expect(await pollOne(fresh)).toMatchObject({ removed: 1 });
    expect((await onlyFeed(t))._id).toBe(fresh);
    expect((await live(t)).map((e) => e.title)).toEqual(["Eye exam"]);
  });

  it("leaves a failing calendar connected when an unrelated one is added", async () => {
    const t = makeBackend();
    const householdId = await createFamilyHousehold(t);
    serve(JAN_5);
    await connect(t, householdId);
    answer = () => new Response("gone", { status: 404 });
    await poll(t);
    vi.setSystemTime(NOW + SIX_HOURS_LATER);
    serve({ uid: "choir", start: "20270106T170000Z", title: "Choir" });
    await connect(t, householdId, "pat", `${LINK}-choir`);
    expect(await t.run(async (ctx) => await ctx.db.query("calendarFeeds").collect())).toHaveLength(
      2,
    );
    expect(await live(t)).toHaveLength(2);
  });

  it("shows the calendar's dates once Sunny's own repeating event is gone", async () => {
    const t = makeBackend();
    const householdId = await createFamilyHousehold(t);
    const eventId = await insertEvent(t, householdId, {
      title: "Physio",
      startsOn: "2026-12-29",
      startTime: "10:00",
      repeatDays: [2],
    });
    serve({ uid: "p", start: "20261229T150000Z", title: "Physio", rrule: "FREQ=WEEKLY;COUNT=3" });
    await connect(t, householdId);
    await change(t, householdId, { repeatUntil: "2026-12-31" });
    expect(await poll(t)).toMatchObject({ added: 2 });
    await t
      .withIdentity({ subject: "pat" })
      .mutation(api.calendar.cancelEvent, { householdId, eventId });
    expect(await poll(t)).toMatchObject({ added: 1 });
    expect(await poll(t)).toMatchObject({ added: 0, removed: 0 });
    expect(await live(t)).toHaveLength(3);
  });

  it("links a new entry to an appointment already moved there in Sunny", async () => {
    const t = makeBackend();
    const householdId = await createFamilyHousehold(t);
    const moved = { uid: "new", start: "20270112T190000Z" };
    serve(JAN_5);
    await connect(t, householdId);
    await change(t, householdId, { onDate: "2027-01-12", startTime: "14:00" });
    serve(JAN_5, moved);
    expect(await poll(t)).toMatchObject({ added: 0 });
    serve({ ...JAN_5, start: "20270106T150000Z" }, moved);
    expect(await poll(t)).toMatchObject({ added: 1 });
    expect((await live(t)).map((e) => e.startsOn).sort()).toEqual(["2027-01-06", "2027-01-12"]);
    serve(moved);
    expect(await poll(t)).toMatchObject({ removed: 1 });
    serve();
    expect(await poll(t)).toMatchObject({ removed: 1 });
    expect(await live(t)).toEqual([]);
  });

  it("does not double an appointment that a caregiver already added at its new time", async () => {
    const t = makeBackend();
    const householdId = await createFamilyHousehold(t);
    serve(JAN_5);
    await connect(t, householdId);
    const eventId = await insertEvent(t, householdId, {
      title: "Dentist",
      startsOn: "2027-01-12",
      startTime: "14:00",
    });
    serve({ ...JAN_5, start: "20270112T190000Z" });
    expect(await poll(t)).toMatchObject({ added: 0, removed: 1 });
    expect(await poll(t)).toMatchObject({ added: 0, changed: 0, removed: 0 });
    expect(await live(t)).toMatchObject([{ _id: eventId }]);
  });

  it("keeps a new entry's appointment when the entry it replaced moves later", async () => {
    const t = makeBackend();
    const householdId = await createFamilyHousehold(t);
    const moved = { uid: "new", start: "20270112T190000Z" };
    serve(JAN_5);
    await connect(t, householdId);
    await change(t, householdId, { onDate: "2027-01-12", startTime: "14:00" });
    serve(JAN_5, moved);
    await poll(t);
    await change(t, householdId, { startTime: "15:00" });
    serve({ ...JAN_5, start: "20270106T150000Z" }, moved);
    await poll(t);
    expect((await live(t)).map((e) => `${e.startsOn} ${e.startTime}`).sort()).toEqual([
      "2027-01-06 10:00",
      "2027-01-12 15:00",
    ]);
  });

  it("keeps an appointment that another connected calendar still has", async () => {
    const t = makeBackend();
    const householdId = await createFamilyHousehold(t);
    serve(JAN_5);
    await connect(t, householdId);
    const first = await onlyFeed(t);
    serve({ ...JAN_5, uid: "other" });
    expect(await connect(t, householdId, "pat", `${LINK}-second`)).toMatchObject({ added: 0 });
    const disconnect = async (feedId: Id<"calendarFeeds">) =>
      await t
        .withIdentity({ subject: "pat" })
        .mutation(api.calendarFeeds.disconnect, { householdId, feedId });
    expect(await disconnect(first._id)).toEqual({ removed: 0 });
    expect(await live(t)).toHaveLength(1);
    expect(await disconnect((await onlyFeed(t))._id)).toEqual({ removed: 1 });
  });

  it("does not copy dates that a repeating Sunny event already covers", async () => {
    const t = makeBackend();
    const householdId = await createFamilyHousehold(t);
    await insertEvent(t, householdId, {
      title: "Physio",
      startsOn: "2026-12-29",
      startTime: "10:00",
      repeatDays: [2],
    });
    const physio = { uid: "p", start: "20261229T150000Z", title: "Physio" };
    serve({ ...physio, rrule: "FREQ=WEEKLY;COUNT=2" });
    expect(await connect(t, householdId)).toMatchObject({ added: 0 });
    serve({ ...physio, rrule: "FREQ=WEEKLY;COUNT=5" });
    expect(await poll(t)).toMatchObject({ added: 0 });
    expect(await live(t)).toHaveLength(1);
  });

  it("does not take one shared word for the same appointment", async () => {
    const t = makeBackend();
    const householdId = await createFamilyHousehold(t);
    await insertEvent(t, householdId, {
      title: "Pick up Dr. Lee prescription",
      startsOn: "2027-01-05",
      startTime: "10:00",
    });
    serve({ ...JAN_5, title: "Dr. Lee cardiology" });
    expect(await connect(t, householdId)).toMatchObject({ added: 1 });
  });

  it("does not check the calendar of a paused household", async () => {
    const t = makeBackend();
    const householdId = await createFamilyHousehold(t);
    serve(JAN_5);
    await connect(t, householdId);
    await t.run(async (ctx) => await ctx.db.patch(householdId, { backgroundPaused: true }));
    serve();
    expect(await poll(t)).toBeNull();
    expect(await live(t)).toHaveLength(1);
  });

  it("removes upcoming imported appointments on disconnect", async () => {
    const t = makeBackend();
    const householdId = await createFamilyHousehold(t);
    serve(JAN_5);
    await connect(t, householdId);
    const feedId = (await onlyFeed(t))._id;
    await expect(
      t
        .withIdentity({ subject: "val" })
        .mutation(api.calendarFeeds.disconnect, { householdId, feedId }),
    ).rejects.toThrow();
    expect(
      await t
        .withIdentity({ subject: "pat" })
        .mutation(api.calendarFeeds.disconnect, { householdId, feedId }),
    ).toEqual({ removed: 1 });
    expect(await live(t)).toEqual([]);
    expect(await t.run(async (ctx) => await ctx.db.query("calendarFeedLinks").collect())).toEqual(
      [],
    );
  });

  it("refuses viewers, devices, outsiders and other links", async () => {
    const t = makeBackend();
    const householdId = await createFamilyHousehold(t);
    serve(JAN_5);
    for (const subject of ["val", "phone", "stranger"]) {
      await expect(connect(t, householdId, subject)).rejects.toThrow();
    }
    await expect(
      t.withIdentity({ subject: "pat" }).action(api.calendarFeeds.connect, {
        householdId,
        link: "https://example.com/published/2/x",
      }),
    ).rejects.toThrow(/iCloud calendar link/);
  });
});
