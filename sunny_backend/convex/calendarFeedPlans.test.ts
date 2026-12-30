import { describe, expect, it, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Doc } from "./_generated/dataModel";
import {
  JAN_5,
  LINK,
  change,
  connect,
  live,
  notices,
  onlyFeed,
  poll,
  serve,
  useFeedClock,
} from "./calendarFeeds.helpers";
import type { Entry } from "./calendarFeeds.helpers";
import type { AddEventArgs } from "./calendar";
import { deviceStateOf, familyHome, runTool } from "./testing.helpers";
import type { Home } from "./testing.helpers";

useFeedClock();

const PLAN = { leaveAt: "09:15", driver: "Sarah", directions: ["Take the B12 bus."] };
const NO_PLAN = { leaveAt: undefined, driver: undefined, directions: undefined };
const DENTIST = { title: "Dentist", onDate: "2027-01-05", startTime: "10:00" };
const PHYSIO = { title: "Physio", onDate: "2026-12-29", startTime: "10:00", repeatDays: [2] };
const SERIES: Entry = {
  uid: "p",
  start: "20261229T150000Z",
  title: "Physio",
  rrule: "FREQ=WEEKLY;COUNT=4",
};
const WITHOUT_JAN_5: Entry = { ...SERIES, exdate: "20270105T150000Z" };
const MOVED_JAN_5: Entry = {
  uid: "p",
  start: "20270106T190000Z",
  title: "Physio",
  movedFrom: "20270105T150000Z",
};

async function add(h: Home, event: AddEventArgs) {
  return await h.pat.mutation(api.calendar.addEvent, { householdId: h.householdId, ...event });
}

async function linked(event: AddEventArgs, ...entries: Entry[]): Promise<Home> {
  const h = await familyHome();
  await add(h, event);
  serve(...entries);
  await connect(h.t, h.householdId);
  return h;
}

async function planned(h: Home): Promise<Doc<"events">> {
  return (await live(h.t)).find((event) => event.createdVia === "caregiver")!;
}

async function disconnect(h: Home) {
  return await h.pat.mutation(api.calendarFeeds.disconnect, {
    householdId: h.householdId,
    feedId: (await onlyFeed(h.t))._id,
  });
}

async function cardOn(h: Home, date: string): Promise<string | null> {
  const now = Date.now();
  vi.setSystemTime(Date.parse(`${date}T14:00:00Z`));
  const { leaving } = await deviceStateOf(h);
  vi.setSystemTime(now);
  return leaving?.leaveAt ?? null;
}

describe("a caregiver's event whose entry leaves the linked calendar", () => {
  it("stays without its plan, and the caregivers are told once", async () => {
    const h = await linked({ ...DENTIST, ...PLAN }, JAN_5);
    expect(await cardOn(h, "2027-01-05")).toBe("9:15");
    serve();
    expect(await poll(h.t)).toMatchObject({ removed: 0 });
    await poll(h.t);
    expect(await planned(h)).toMatchObject({ title: "Dentist", startsOn: "2027-01-05" });
    expect(await planned(h)).not.toHaveProperty("leaveAt");
    expect(await planned(h)).not.toHaveProperty("driver");
    expect(await planned(h)).not.toHaveProperty("directions");
    expect(await cardOn(h, "2027-01-05")).toBeNull();
    expect(await notices(h.t)).toEqual([
      'The linked calendar no longer has "Dentist", planned for Tuesday, January 5 at 10:00 AM.\nIt is still in Sunny, but Sunny removed the plan for leaving (leave at 9:15 AM). If this appointment is still on, tell Sunny again when to leave.',
    ]);
    const audits = await h.t.run(async (ctx) => await ctx.db.query("auditLog").collect());
    expect(audits.at(-1)!.detail).toMatchObject({ removedPlan: PLAN });
  });

  it("changes nothing when it had no plan", async () => {
    const h = await linked(DENTIST, JAN_5);
    const before = await planned(h);
    serve();
    await poll(h.t);
    expect(await planned(h)).toEqual(before);
    expect(await notices(h.t)).toEqual([]);
  });

  it("keeps the plan while another connected calendar has the entry", async () => {
    const h = await linked({ ...DENTIST, ...PLAN }, JAN_5);
    const first = await onlyFeed(h.t);
    serve({ ...JAN_5, uid: "other" });
    await connect(h.t, h.householdId, "pat", `${LINK}-second`);
    serve();
    await h.t.action(internal.calendarFeeds.poll, { feedId: first._id });
    expect(await planned(h)).toMatchObject(PLAN);
    expect(await notices(h.t)).toEqual([]);
  });

  it("keeps the plan when the same check finds the entry again under a longer title", async () => {
    const h = await linked({ ...DENTIST, ...PLAN }, JAN_5);
    serve({ ...JAN_5, uid: "again", title: "Dentist with Dr. Lee" });
    await poll(h.t);
    expect(await live(h.t)).toMatchObject([PLAN]);
    expect(await notices(h.t)).toEqual([]);
  });

  it("keeps the plan once a caregiver moved it, or once it has started", async () => {
    const moved = await linked({ ...DENTIST, ...PLAN }, JAN_5);
    await change(moved.t, moved.householdId, { onDate: "2027-01-12" });
    serve();
    await poll(moved.t);
    expect(await planned(moved)).toMatchObject(PLAN);
    const started = await linked({ ...DENTIST, ...PLAN }, JAN_5);
    vi.setSystemTime(Date.parse("2027-01-05T15:30:00Z"));
    serve();
    await poll(started.t);
    expect(await planned(started)).toMatchObject(PLAN);
    expect([...(await notices(moved.t)), ...(await notices(started.t))]).toEqual([]);
  });

  it.each([
    ["one event", { ...DENTIST, ...PLAN }, JAN_5],
    ["a series", { ...PHYSIO, ...PLAN }, SERIES],
  ])("keeps the plan of %s when the calendar is disconnected", async (_, event, entry) => {
    const h = await linked(event, entry);
    const before = await planned(h);
    expect(await disconnect(h)).toEqual({ removed: 0 });
    expect(await planned(h)).toEqual(before);
    expect(await notices(h.t)).toEqual([]);
  });
});

describe("one date of a caregiver's series that the calendar moves or cancels", () => {
  const GONE = 'The linked calendar no longer has "Physio" on Tuesday, January 5 at 10:00 AM.';
  const OFF =
    "The event is still in Sunny on that date, but the display won't show when to leave (leave at 9:15 AM). The other dates keep the plan for leaving.";

  it.each([
    ["cancels", [WITHOUT_JAN_5], ""],
    [
      "moves",
      [SERIES, MOVED_JAN_5],
      " It has a similar entry on Wednesday, January 6 at 2:00 PM, which you can see in the app.",
    ],
  ])("%s it: no card that day, one notice, the plan stays", async (_, entries, similar) => {
    const h = await linked({ ...PHYSIO, ...PLAN }, SERIES);
    serve(...entries);
    await poll(h.t);
    const after = await planned(h);
    await poll(h.t);
    await poll(h.t);
    expect(await planned(h)).toEqual(after);
    expect(after).toMatchObject({ ...PLAN, noLeaveDates: ["2027-01-05"] });
    expect(await cardOn(h, "2026-12-29")).toBe("9:15");
    expect(await cardOn(h, "2027-01-05")).toBeNull();
    expect(await cardOn(h, "2027-01-12")).toBe("9:15");
    expect(await notices(h.t)).toEqual([`${GONE}${similar}\n${OFF}`]);
  });

  it("shows no leave time for that date in the app and to the chat agent", async () => {
    const h = await linked({ ...PHYSIO, ...PLAN }, SERIES);
    serve(WITHOUT_JAN_5);
    await poll(h.t);
    const range = { from: "2026-12-29", to: "2027-01-12" };
    const shown = await h.pat.query(api.calendar.listEvents, {
      householdId: h.householdId,
      ...range,
    });
    expect(shown.map((o) => [o.localDate, o.leaveAt, o.driver])).toEqual([
      ["2026-12-29", "09:15", "Sarah"],
      ["2027-01-05", null, null],
      ["2027-01-12", "09:15", "Sarah"],
    ]);
    const told = await runTool(h.t, h.householdId, "update_event", {
      event_id: (await planned(h))._id,
      changes: { leave_at: "09:00" },
    });
    expect(JSON.parse(told.text).leave_note).toContain("not on 2027-01-05");
  });

  it.each([
    ["cancelled", [WITHOUT_JAN_5]],
    ["moved", [SERIES, MOVED_JAN_5]],
  ])("brings the card back when the calendar restores a %s date", async (_, entries) => {
    const h = await linked({ ...PHYSIO, ...PLAN }, SERIES);
    const before = await planned(h);
    serve(...entries);
    await poll(h.t);
    serve(SERIES);
    await poll(h.t);
    await poll(h.t);
    expect(await planned(h)).toEqual(before);
    expect(await cardOn(h, "2027-01-05")).toBe("9:15");
    expect(await live(h.t)).toHaveLength(1);
    expect(await notices(h.t)).toHaveLength(1);
  });

  it("covers a date that moves onto another date of the same series", async () => {
    const h = await linked({ ...PHYSIO, repeatDays: [2, 4], ...PLAN }, SERIES);
    serve(SERIES, { ...MOVED_JAN_5, start: "20270107T150000Z" });
    await poll(h.t);
    expect(await planned(h)).toMatchObject({ noLeaveDates: ["2027-01-05"] });
    expect(await notices(h.t)).toHaveLength(1);
  });

  it("covers an imported appointment that a caregiver made repeating", async () => {
    const h = await familyHome();
    serve(JAN_5);
    await connect(h.t, h.householdId);
    await change(h.t, h.householdId, { repeatDays: [2], ...PLAN });
    serve({ ...JAN_5, start: "20270107T150000Z" });
    await poll(h.t);
    expect(await cardOn(h, "2027-01-05")).toBeNull();
    expect(await cardOn(h, "2027-01-12")).toBe("9:15");
    expect(await notices(h.t)).toHaveLength(1);
  });

  it("names several dates in one notice", async () => {
    const h = await linked({ ...PHYSIO, ...PLAN }, SERIES);
    serve({ ...SERIES, rrule: "FREQ=WEEKLY;COUNT=2" });
    await poll(h.t);
    expect(await planned(h)).toMatchObject({ noLeaveDates: ["2027-01-12", "2027-01-19"] });
    expect(await notices(h.t)).toEqual([
      expect.stringContaining(
        'no longer has "Physio" on Tuesday, January 12 and Tuesday, January 19 at 10:00 AM.',
      ),
    ]);
  });

  it("removes the whole plan when the calendar has no date of the series left", async () => {
    const h = await linked({ ...PHYSIO, ...PLAN }, SERIES);
    serve(WITHOUT_JAN_5);
    await poll(h.t);
    serve();
    await poll(h.t);
    await poll(h.t);
    const event = await planned(h);
    expect(event).toMatchObject({ repeatDays: [2] });
    for (const field of [...Object.keys(NO_PLAN), "noLeaveDates"]) {
      expect(event).not.toHaveProperty(field);
    }
    const posts = await notices(h.t);
    expect(posts).toHaveLength(2);
    expect(posts[1]).toContain('The linked calendar no longer has "Physio".\nIt is still in Sunny');
  });

  it("is told to nobody without a plan, and a plan made later skips the date", async () => {
    const h = await linked(PHYSIO, SERIES);
    serve(WITHOUT_JAN_5);
    await poll(h.t);
    expect(await notices(h.t)).toEqual([]);
    await change(h.t, h.householdId, PLAN);
    expect(await cardOn(h, "2027-01-05")).toBeNull();
    expect(await cardOn(h, "2027-01-12")).toBe("9:15");
  });

  it("stays skipped through a caregiver's changes while the series still has the date", async () => {
    const h = await linked({ ...PHYSIO, ...PLAN }, SERIES);
    serve(WITHOUT_JAN_5);
    await poll(h.t);
    await change(h.t, h.householdId, { startTime: "11:00", leaveAt: "10:15" });
    expect(await planned(h)).toMatchObject({ noLeaveDates: ["2027-01-05"] });
    await change(h.t, h.householdId, { repeatDays: [3] });
    expect(await planned(h)).not.toHaveProperty("noLeaveDates");
  });

  it("is forgotten once the date is past, or once the event stops repeating", async () => {
    const past = await linked({ ...PHYSIO, ...PLAN }, SERIES);
    serve(WITHOUT_JAN_5);
    await poll(past.t);
    vi.setSystemTime(Date.parse("2027-01-06T17:00:00Z"));
    await poll(past.t);
    expect(await planned(past)).not.toHaveProperty("noLeaveDates");
    vi.setSystemTime(Date.parse("2026-12-27T17:00:00Z"));
    const once = await linked({ ...PHYSIO, ...PLAN }, SERIES);
    serve(WITHOUT_JAN_5);
    await poll(once.t);
    await change(once.t, once.householdId, { onDate: "2027-01-05", repeatDays: null });
    expect(await planned(once)).not.toHaveProperty("noLeaveDates");
    expect(await cardOn(once, "2027-01-05")).toBe("9:15");
  });
});
