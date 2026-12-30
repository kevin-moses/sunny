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
import { loadDeviceState } from "./lib/deviceState";
import { addDays, isoWeekday, zonedInstant } from "./lib/time";
import { familyHome, runTool } from "./testing.helpers";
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

async function cardOn(h: Home, date: string, time = "09:00"): Promise<string | null> {
  const at = zonedInstant(date, time, "America/New_York");
  const { leaving } = await h.t.run(async (ctx) => await loadDeviceState(ctx, h.householdId, at));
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
  const GONE = 'The linked calendar no longer has "Physio" at 10:00 AM on Tuesday, January 5.';
  const OFF =
    "It is still in Sunny, but on that date the display won't show when to leave (leave at 9:15 AM). The other dates stay as they were. If it is still on, tell Sunny.";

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
    expect(after).toMatchObject(PLAN);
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
    expect(await cardOn(h, "2027-01-05")).toBeNull();
    expect(await cardOn(h, "2027-01-07")).toBe("9:15");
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
    serve({ ...SERIES, exdate: "20270105T150000Z,20270112T150000Z" });
    await poll(h.t);
    expect(await notices(h.t)).toEqual([
      expect.stringContaining(
        'no longer has "Physio" at 10:00 AM on Tuesday, January 5 and Tuesday, January 12.',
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
    for (const field of [...Object.keys(NO_PLAN), "offCalendar"]) {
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

  it("is forgotten once the date is past", async () => {
    const h = await linked({ ...PHYSIO, ...PLAN }, SERIES);
    serve(WITHOUT_JAN_5);
    await poll(h.t);
    vi.setSystemTime(Date.parse("2027-01-06T17:00:00Z"));
    await poll(h.t);
    expect(await planned(h)).not.toHaveProperty("offCalendar");
  });
});

const WEEKLY: Entry = { ...SERIES, start: "20261229T100000", rrule: "FREQ=WEEKLY" };
const WEEKLY_UTC: Entry = { ...SERIES, rrule: "FREQ=WEEKLY" };
const TUE_THU: Entry = { ...WEEKLY, rrule: "FREQ=WEEKLY;BYDAY=TU,TH" };
const ENDED: Entry = { ...WEEKLY, rrule: "FREQ=WEEKLY;UNTIL=20270105T100000" };
const LATER_AT_2: Entry = { ...WEEKLY, uid: "p2", start: "20270112T140000" };
const NO_JAN_5: Entry = { ...WEEKLY, exdate: "20270105T100000" };
const JAN_5_AT_11: Entry = {
  uid: "p",
  start: "20270105T110000",
  title: "Physio",
  movedFrom: "20270105T100000",
};
const THREE_A_DAY = ["070000", "080000", "180000"].map((time): Entry => ({
  uid: `walk-${time}`,
  start: `20261228T${time}`,
  title: `Walk ${time}`,
  rrule: "FREQ=DAILY",
}));

async function wrongCards(
  h: Home,
  from: string,
  through: string,
  isOn: (date: string) => boolean,
): Promise<string[]> {
  const wrong: string[] = [];
  for (let date = from; date <= through; date = addDays(date, 1)) {
    vi.setSystemTime(zonedInstant(date, "09:00", "America/New_York"));
    await poll(h.t);
    if (![2, 4].includes(isoWeekday(date))) continue;
    const shown = (await cardOn(h, date)) === "9:15";
    if (shown !== isOn(date)) wrong.push(date);
  }
  return wrong;
}

const isTuesday = (date: string) => isoWeekday(date) === 2;

describe("the card on each date, with the clock running past the 90 days that Sunny reads", () => {
  it.each<[string, { days?: number[]; before: Entry[]; after: Entry[] }, (d: string) => boolean]>([
    ["never changes", { before: [WEEKLY], after: [WEEKLY] }, isTuesday],
    ["never changes, in UTC", { before: [WEEKLY_UTC], after: [WEEKLY_UTC] }, isTuesday],
    [
      "never changes, in a calendar with more than 200 entries",
      { before: [WEEKLY, ...THREE_A_DAY], after: [WEEKLY, ...THREE_A_DAY] },
      isTuesday,
    ],
    ["ends", { before: [WEEKLY], after: [ENDED] }, (d) => isTuesday(d) && d <= "2027-01-05"],
    [
      "ends, in a calendar with more than 200 entries",
      { before: [WEEKLY, ...THREE_A_DAY], after: [ENDED, ...THREE_A_DAY] },
      (d) => isTuesday(d) && d <= "2027-01-05",
    ],
    [
      "gets another time from one date on",
      { before: [WEEKLY], after: [ENDED, LATER_AT_2] },
      (d) => isTuesday(d) && d <= "2027-01-05",
    ],
    [
      "skips the last two dates that Sunny has read",
      {
        before: [WEEKLY],
        after: [{ ...WEEKLY, exdate: "20270316T100000,20270323T100000" }],
      },
      (d) => isTuesday(d) && d !== "2027-03-16" && d !== "2027-03-23",
    ],
    [
      "loses one of its two weekdays",
      {
        days: [2, 4],
        before: [TUE_THU],
        after: [{ ...TUE_THU, rrule: "FREQ=WEEKLY;BYDAY=TU" }],
      },
      isTuesday,
    ],
  ])(
    "is right when the series %s",
    async (_, { days = [2], before, after }, isOn) => {
      const h = await linked({ ...PHYSIO, repeatDays: days, ...PLAN }, ...before);
      serve(...after);
      await poll(h.t);
      const told = await notices(h.t);
      expect(told).toHaveLength(before[0] === after[0] ? 0 : 1);
      expect(await wrongCards(h, "2026-12-28", "2027-04-20", isOn)).toEqual([]);
      expect(await notices(h.t)).toEqual(told);
    },
    60_000,
  );

  it("is right when a series that ended starts again and then loses one date", async () => {
    const h = await linked({ ...PHYSIO, ...PLAN }, WEEKLY);
    serve(ENDED);
    expect(
      await wrongCards(h, "2026-12-28", "2027-01-20", (d) => isTuesday(d) && d <= "2027-01-05"),
    ).toEqual([]);
    const again = { ...WEEKLY, uid: "again", start: "20270209T100000" };
    serve(ENDED, again);
    expect(
      await wrongCards(h, "2027-01-21", "2027-02-10", (d) => isTuesday(d) && d >= "2027-02-09"),
    ).toEqual([]);
    serve(ENDED, { ...again, exdate: "20270302T100000" });
    expect(
      await wrongCards(h, "2027-02-11", "2027-05-25", (d) => isTuesday(d) && d !== "2027-03-02"),
    ).toEqual([]);
    expect(await notices(h.t)).toHaveLength(2);
  }, 60_000);

  it("stays off after one more date when that is all the calendar got back", async () => {
    const h = await linked({ ...PHYSIO, ...PLAN }, WEEKLY);
    serve(ENDED);
    await poll(h.t);
    serve(ENDED, { uid: "extra", start: "20270126T100000", title: "Physio" });
    const on = ["2026-12-29", "2027-01-05", "2027-01-26"];
    expect(await wrongCards(h, "2026-12-28", "2027-05-04", (d) => on.includes(d))).toEqual([]);
    expect(await notices(h.t)).toHaveLength(1);
  }, 60_000);

  it("keeps the card while the entry of the series cannot be read", async () => {
    const h = await linked({ ...PHYSIO, ...PLAN }, WEEKLY);
    serve({ ...WEEKLY, start: "garbage" });
    expect(await poll(h.t)).toMatchObject({ unread: 1 });
    expect(await wrongCards(h, "2026-12-28", "2027-01-20", isTuesday)).toEqual([]);
    serve(WEEKLY);
    expect(await wrongCards(h, "2027-01-21", "2027-02-10", isTuesday)).toEqual([]);
    expect(await notices(h.t)).toEqual([]);
  }, 60_000);

  it("changes nothing in ten equal checks", async () => {
    const h = await linked({ ...PHYSIO, repeatDays: [2, 4], ...PLAN }, TUE_THU);
    serve({ ...ENDED, exdate: "20261229T100000" });
    await poll(h.t);
    const state = async () => ({
      events: await live(h.t),
      told: await notices(h.t),
      audits: await h.t.run(async (ctx) => (await ctx.db.query("auditLog").collect()).length),
    });
    const after = await state();
    for (let n = 0; n < 10; n += 1) await poll(h.t);
    expect(await state()).toEqual(after);
  });
});

describe("what the caregivers read when a series ends in the linked calendar", () => {
  it("names the date from which it is gone", async () => {
    const h = await linked({ ...PHYSIO, ...PLAN }, WEEKLY);
    serve(ENDED, LATER_AT_2);
    await poll(h.t);
    await poll(h.t);
    expect(await notices(h.t)).toEqual([
      'The linked calendar no longer has "Physio" at 10:00 AM from Tuesday, January 12 on. It has a similar entry on Tuesday, January 12 at 2:00 PM, which you can see in the app.\n' +
        "It is still in Sunny, but from then on the display won't show when to leave (leave at 9:15 AM), unless the calendar gets a later date again. The other dates stay as they were. If it is still on, tell Sunny.",
    ]);
  });

  it("names the weekday when only that one is gone", async () => {
    const h = await linked({ ...PHYSIO, repeatDays: [2, 4], ...PLAN }, TUE_THU);
    serve({ ...TUE_THU, rrule: "FREQ=WEEKLY;BYDAY=TU" });
    await poll(h.t);
    expect(await notices(h.t)).toEqual([
      expect.stringContaining('"Physio" at 10:00 AM on Thursdays from December 31 on.'),
    ]);
  });
});

describe("a caregiver's change to a series with dates that the calendar no longer has", () => {
  it("shows the card on a date that the calendar moved to the series' new time", async () => {
    const h = await linked({ ...PHYSIO, ...PLAN }, WEEKLY);
    serve(WEEKLY, JAN_5_AT_11);
    await poll(h.t);
    const { _id: eventId } = await planned(h);
    await h.pat.mutation(api.calendar.updateEvent, {
      householdId: h.householdId,
      eventId,
      changes: { startTime: "11:00", leaveAt: "10:15" },
    });
    expect(await cardOn(h, "2027-01-05", "10:00")).toBe("10:15");
    serve({ ...WEEKLY, start: "20261229T110000" });
    await poll(h.t);
    await poll(h.t);
    expect(await live(h.t)).toHaveLength(1);
    for (const date of ["2026-12-29", "2027-01-05", "2027-01-12"]) {
      expect(await cardOn(h, date, "10:00")).toBe("10:15");
    }
    serve({ ...WEEKLY, start: "20261229T110000", exdate: "20270112T110000" });
    await poll(h.t);
    expect(await cardOn(h, "2027-01-05", "10:00")).toBe("10:15");
    expect(await cardOn(h, "2027-01-12", "10:00")).toBeNull();
  });

  it.each([
    ["other days", { repeatDays: [4] }, { repeatDays: [2] }],
    ["another time", { startTime: "11:00" }, { startTime: "10:00", leaveAt: "09:15" }],
  ])("keeps the date off through %s and back", async (_, there, back) => {
    const h = await linked({ ...PHYSIO, ...PLAN }, WEEKLY);
    serve(NO_JAN_5);
    await poll(h.t);
    for (const changes of [there, back]) {
      await change(h.t, h.householdId, changes);
      await poll(h.t);
    }
    expect(await live(h.t)).toHaveLength(1);
    expect(await cardOn(h, "2027-01-05")).toBeNull();
    expect(await cardOn(h, "2027-01-12")).toBe("9:15");
    serve({ ...NO_JAN_5, exdate: "20270105T100000,20270112T100000" });
    await poll(h.t);
    expect(await cardOn(h, "2027-01-12")).toBeNull();
    expect(await cardOn(h, "2027-01-19")).toBe("9:15");
  });

  it("keeps the date off when the event stops repeating after a disconnect", async () => {
    const h = await linked({ ...PHYSIO, ...PLAN }, WEEKLY);
    serve({ ...WEEKLY, exdate: "20261229T100000" });
    await poll(h.t);
    await disconnect(h);
    await change(h.t, h.householdId, { repeatDays: null });
    expect(await cardOn(h, "2026-12-29")).toBeNull();
  });

  it("shows the card on the new days that the calendar has after the old ones ended", async () => {
    const h = await linked({ ...PHYSIO, ...PLAN }, WEEKLY);
    serve(ENDED, { ...WEEKLY, uid: "p2", start: "20270114T100000" });
    await poll(h.t);
    await change(h.t, h.householdId, { repeatDays: [4] });
    await poll(h.t);
    expect((await live(h.t)).map(({ startsOn, repeatDays }) => [startsOn, repeatDays])).toEqual([
      ["2026-12-29", [4]],
      ["2026-12-29", undefined],
      ["2027-01-05", undefined],
    ]);
    expect(await cardOn(h, "2027-01-14")).toBe("9:15");
  });

  it("leaves an imported event alone that a caregiver has added to", async () => {
    const h = await familyHome();
    serve({ ...WEEKLY, rrule: "FREQ=WEEKLY;COUNT=2" });
    await connect(h.t, h.householdId);
    await change(h.t, h.householdId, { notes: "Bring the brace" });
    await add(h, { ...PHYSIO, ...PLAN });
    await poll(h.t);
    expect((await live(h.t)).map((event) => [event.startsOn, event.notes])).toEqual([
      ["2026-12-29", "Bring the brace"],
      ["2026-12-29", undefined],
    ]);
  });
});

describe("a caregiver who says that a date is still on", () => {
  async function update(h: Home, changes: Record<string, unknown>) {
    const { _id: event_id } = await planned(h);
    const { text, isError } = await runTool(h.t, h.householdId, "update_event", {
      event_id,
      changes,
    });
    return { text, isError, note: isError ? undefined : JSON.parse(text).leave_note };
  }

  it("gets the card back on that date, with one row, for good", async () => {
    const h = await linked({ ...PHYSIO, ...PLAN }, WEEKLY);
    serve(NO_JAN_5);
    await poll(h.t);
    const { note } = await update(h, { leave_at: "09:15" });
    expect(note).toContain("not on 2027-01-05");
    expect(note).toContain("no longer has the event at 10:00");
    expect(note).toContain("still_on");
    expect(note).toContain("Do not add a separate event");
    expect((await update(h, { still_on: { dates: ["2027-01-05"] } })).note).toBeUndefined();
    for (let n = 0; n < 3; n += 1) await poll(h.t);
    expect(await cardOn(h, "2027-01-05")).toBe("9:15");
    expect(await live(h.t)).toHaveLength(1);
    expect(await notices(h.t)).toHaveLength(1);
  });

  it("keeps it on when the calendar ends the series around it", async () => {
    const h = await linked({ ...PHYSIO, ...PLAN }, WEEKLY);
    serve({ ...WEEKLY, exdate: "20270119T100000" });
    await poll(h.t);
    await update(h, { still_on: { dates: ["2027-01-19"] } });
    serve(ENDED);
    await poll(h.t);
    expect(await cardOn(h, "2027-01-12")).toBeNull();
    expect(await cardOn(h, "2027-01-19")).toBe("9:15");
    expect(await cardOn(h, "2027-01-26")).toBeNull();
  });

  it("can say it of one date after the end of the series", async () => {
    const h = await linked({ ...PHYSIO, ...PLAN }, WEEKLY);
    serve(ENDED);
    await poll(h.t);
    const { note } = await update(h, { still_on: { dates: ["2027-01-19"] } });
    expect(note).toContain("not on any Tuesday from 2027-01-12 on (except 2027-01-19)");
    await poll(h.t);
    expect(await cardOn(h, "2027-01-12")).toBeNull();
    expect(await cardOn(h, "2027-01-19")).toBe("9:15");
    expect(await cardOn(h, "2027-01-26")).toBeNull();
  });

  it("loses the card again only when the calendar had the date back and lost it", async () => {
    const h = await linked({ ...PHYSIO, ...PLAN }, WEEKLY);
    serve(NO_JAN_5);
    await poll(h.t);
    await update(h, { still_on: { dates: ["2027-01-05"] } });
    serve(WEEKLY);
    await poll(h.t);
    serve(NO_JAN_5);
    await poll(h.t);
    expect(await cardOn(h, "2027-01-05")).toBeNull();
    expect(await notices(h.t)).toHaveLength(2);
  });

  it("can say it of every date from the end of the series on", async () => {
    const h = await linked({ ...PHYSIO, ...PLAN }, WEEKLY);
    serve(ENDED);
    await poll(h.t);
    expect((await update(h, { leave_at: "09:15" })).note).toContain(
      "not on any Tuesday from 2027-01-12 on",
    );
    expect((await update(h, { still_on: { later: true } })).note).toBeUndefined();
    expect(await wrongCards(h, "2026-12-28", "2027-04-20", isTuesday)).toEqual([]);
    expect(await notices(h.t)).toHaveLength(1);
  }, 60_000);

  it("keeps the later dates on when the calendar then loses the earlier ones", async () => {
    const h = await linked({ ...PHYSIO, ...PLAN }, WEEKLY);
    serve({ ...WEEKLY, rrule: "FREQ=WEEKLY;UNTIL=20270112T100000" });
    await poll(h.t);
    await update(h, { still_on: { later: true } });
    serve({ ...WEEKLY, rrule: "FREQ=WEEKLY;COUNT=1" });
    await poll(h.t);
    serve();
    await poll(h.t);
    for (const date of ["2026-12-29", "2027-01-05", "2027-01-12"]) {
      expect(await cardOn(h, date)).toBeNull();
    }
    expect(await cardOn(h, "2027-01-19")).toBe("9:15");
  });

  it("is refused for a date that the event does not have", async () => {
    const h = await linked({ ...PHYSIO, ...PLAN }, WEEKLY);
    serve(NO_JAN_5);
    await poll(h.t);
    const wrong = await update(h, { still_on: { dates: ["2027-01-06"] } });
    expect(wrong).toMatchObject({ isError: true });
    expect(wrong.text).toContain("not on 2027-01-06");
  });
});
