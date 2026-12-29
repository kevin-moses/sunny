import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { EventChanges } from "./calendar";
import { buildGoogleEvent, eventSyncPayload } from "./lib/googleEvent";
import { followOutsideChange } from "./lib/movedEvent";
import {
  addConnection,
  addEntry,
  deviceStateOf,
  familyHome,
  insertEvent,
  pairFetchingDisplay,
} from "./testing.helpers";
import type { Home } from "./testing.helpers";

const NOW = Date.parse("2026-11-12T15:00:00Z");
const TODAY = "2026-11-12";
const VISIT = {
  title: "Dr. Patel",
  onDate: TODAY,
  startTime: "14:00",
  place: "45 Main Street",
  leaveAt: "13:15",
  driver: "Sarah",
};

function clock(time: string): void {
  vi.setSystemTime(Date.parse(`${TODAY}T${time}:00-05:00`));
}

async function add(h: Home, fields: object = {}) {
  return await h.pat.mutation(api.calendar.addEvent, {
    householdId: h.householdId,
    ...VISIT,
    ...fields,
  });
}

async function update(h: Home, eventId: Id<"events">, changes: EventChanges) {
  return await h.pat.mutation(api.calendar.updateEvent, {
    householdId: h.householdId,
    eventId,
    changes,
  });
}

async function row(h: Home, eventId: Id<"events">): Promise<Doc<"events">> {
  return await h.t.run(async (ctx) => (await ctx.db.get(eventId))!);
}

async function posts(h: Home): Promise<string[]> {
  return await h.t.run(async (ctx) =>
    (await ctx.db.query("chatPosts").collect()).map((post) => post.body),
  );
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
});

afterEach(() => {
  vi.useRealTimers();
});

describe("the card in the device state", () => {
  test("opens and closes with the clock", async () => {
    const h = await familyHome();
    await add(h);
    const versions: string[] = [];
    for (const [time, shown] of [
      ["12:14", false],
      ["12:15", true],
      ["13:59", true],
      ["14:00", false],
    ] as const) {
      clock(time);
      const { leaving, displayVersion } = await deviceStateOf(h);
      expect(leaving !== null, time).toBe(shown);
      versions.push(displayVersion);
    }
    expect(versions[1]).not.toBe(versions[0]);
    expect(versions[2]).toBe(versions[1]);
    expect(versions[3]).not.toBe(versions[2]);
  });

  test("carries the caregiver's words, with clock times", async () => {
    const h = await familyHome();
    await add(h);
    clock("13:00");
    expect((await deviceStateOf(h)).leaving).toMatchObject({
      label: "Dr. Patel",
      time: "2:00",
      leaveAt: "1:15",
      driver: "Sarah",
      place: "45 Main Street",
      directions: [],
    });
  });

  test("goes at once when the event is cancelled, and gives the frame a new ETag", async () => {
    const h = await familyHome();
    const { fetchPage } = await pairFetchingDisplay(h);
    const etag = async () => (await fetchPage("now")).headers.get("ETag");
    const { eventId } = await add(h);
    clock("12:14");
    const before = await etag();
    clock("12:15");
    const open = await etag();
    expect(open).not.toBe(before);
    await h.pat.mutation(api.calendar.cancelEvent, { householdId: h.householdId, eventId });
    expect((await deviceStateOf(h)).leaving).toBeNull();
    expect(await etag()).not.toBe(open);
  });

  test("shows every date of a repeating event", async () => {
    const h = await familyHome();
    await add(h, { repeatDays: [4] });
    clock("13:00");
    expect((await deviceStateOf(h)).leaving?.localDate).toBe(TODAY);
    vi.setSystemTime(Date.parse("2026-11-19T18:00:00Z"));
    expect((await deviceStateOf(h)).leaving?.localDate).toBe("2026-11-19");
  });

  test("wall.view tells the caregiver app what the left card shows", async () => {
    const h = await familyHome();
    await add(h);
    const view = () => h.pat.query(api.wall.view, { householdId: h.householdId });
    expect((await view()).nowPage.card).toEqual({ kind: "clear", allDone: false });
    clock("12:15");
    expect((await view()).nowPage).toMatchObject({
      card: { kind: "leaving", label: "Dr. Patel", leaveAt: "1:15" },
      next: null,
    });
  });
});

describe("the visit's note", () => {
  test("is first until the card shows the visit, and again while a due task holds the card", async () => {
    const h = await familyHome();
    await addEntry(h, "Dr. Patel", { category: "doctor" });
    await addEntry(h, "Bring your list to Dr. Patel", { wall: { show: "always" } });
    await addEntry(h, "The elevator is broken", { wall: { show: "always" } });
    await add(h);
    const first = async () => (await deviceStateOf(h)).wall.notes[0]!.line;
    clock("12:14");
    expect(await first()).toBe("Bring your list to Dr. Patel.");
    clock("12:15");
    expect(await first()).toBe("The elevator is broken.");
    await h.pat.mutation(api.tasks.create, {
      householdId: h.householdId,
      type: "medication",
      title: "Pills",
      displayLabel: "Pills",
      times: ["12:40"],
    });
    clock("12:41");
    await h.t.run(async (ctx) => {
      const instance = (await ctx.db.query("taskInstances").first())!;
      await ctx.db.patch(instance._id, { state: "due" });
    });
    expect((await deviceStateOf(h)).leaving).toBeNull();
    expect(await first()).toBe("Bring your list to Dr. Patel.");
    clock("15:00");
    expect(await first()).toBe("The elevator is broken.");
  });
});

describe("storing the fields", () => {
  test("keeps them, clears each with null and refuses what the panel cannot draw", async () => {
    const h = await familyHome();
    const { eventId } = await add(h, { directions: ["Take the B12 bus."] });
    expect(await row(h, eventId)).toMatchObject({
      leaveAt: "13:15",
      driver: "Sarah",
      directions: ["Take the B12 bus."],
    });
    await expect(update(h, eventId, { leaveAt: "14:00" })).rejects.toThrow(
      "before the event starts",
    );
    await expect(update(h, eventId, { driver: "x".repeat(31) })).rejects.toThrow("30 at most");
    await expect(update(h, eventId, { directions: ["a", "b", "c", "d"] })).rejects.toThrow(
      "3 directions at most",
    );
    await update(h, eventId, { leaveAt: null, driver: null, directions: null });
    const cleared = await row(h, eventId);
    expect([cleared.leaveAt, cleared.driver, cleared.directions]).toEqual([
      undefined,
      undefined,
      undefined,
    ]);
  });

  test("never reaches Google, and a change to them alone queues no sync", async () => {
    const h = await familyHome();
    await addConnection(h.t, h.householdId, { userId: "pat" });
    const eventId = await insertEvent(h.t, h.householdId, {
      title: "Dr. Patel",
      startsOn: TODAY,
      startTime: "14:00",
    });
    await update(h, eventId, {
      leaveAt: "13:15",
      driver: "Sarah",
      directions: ["Take the B12 bus."],
    });
    expect(await h.t.run(async (ctx) => await ctx.db.query("calendarSyncs").collect())).toEqual([]);
    const household = await h.t.run(async (ctx) => (await ctx.db.get(h.householdId))!);
    const sent = JSON.stringify(
      buildGoogleEvent(eventSyncPayload(await row(h, eventId), household)),
    );
    expect(sent).not.toMatch(/Sarah|B12|13:15|1:15/);
  });
});

describe("a moved event", () => {
  test.each(["13:00", "15:00"])(
    "loses its leave time when the start moves to %s, and says so",
    async (startTime) => {
      const h = await familyHome();
      const { eventId } = await add(h);
      expect(await update(h, eventId, { startTime })).toMatchObject({
        leaveAt: null,
        driver: "Sarah",
        removedPlan: { leaveAt: "13:15" },
      });
      const audits = await h.t.run(async (ctx) => await ctx.db.query("auditLog").collect());
      expect(audits.at(-1)!.detail).toMatchObject({ removedPlan: { leaveAt: "13:15" } });
      clock("12:30");
      expect((await deviceStateOf(h)).leaving).toBeNull();
    },
  );

  test("keeps it on another date at the same time, and takes a new one sent with the move", async () => {
    const h = await familyHome();
    const { eventId } = await add(h);
    expect(await update(h, eventId, { onDate: "2026-11-13", startTime: "14:00" })).toMatchObject({
      leaveAt: "13:15",
      removedPlan: {},
    });
    expect(await update(h, eventId, { startTime: "16:00", leaveAt: "15:15" })).toMatchObject({
      leaveAt: "15:15",
      removedPlan: {},
    });
  });

  test("loses its directions at a new place, unless the change sends new ones", async () => {
    const h = await familyHome();
    const { eventId } = await add(h, { directions: ["Take the B12 bus."] });
    expect(await update(h, eventId, { place: " 45 Main Street " })).toMatchObject({
      directions: ["Take the B12 bus."],
      removedPlan: {},
    });
    expect(await update(h, eventId, { place: "900 Ocean Parkway" })).toMatchObject({
      directions: null,
      leaveAt: "13:15",
      driver: "Sarah",
      removedPlan: { directions: ["Take the B12 bus."] },
    });
    expect(
      await update(h, eventId, { place: "12 Elm Street", directions: ["Walk to Elm Street."] }),
    ).toMatchObject({ directions: ["Walk to Elm Street."], removedPlan: {} });
  });
});

describe("a change from a calendar or an email", () => {
  async function plannedVisit() {
    const h = await familyHome();
    const { eventId } = await add(h, { directions: ["Take the B12 bus."] });
    const follow = async (changes: EventChanges) =>
      await h.t.run(async (ctx) => {
        const household = (await ctx.db.get(h.householdId))!;
        const event = (await ctx.db.get(eventId))!;
        await followOutsideChange(
          ctx,
          "The linked calendar",
          { kind: "agent" },
          household,
          event,
          changes,
          Date.now(),
        );
      });
    return { h, eventId, follow };
  }

  const WAS =
    'The linked calendar changed "Dr. Patel", planned for Thursday, November 12 at 2:00 PM.';
  const REMOVED =
    "Sunny removed the old plan for leaving (leave at 1:15 PM). The display won't show when to leave until you tell Sunny again.";

  test.each<[string, EventChanges, string]>([
    ["date", { onDate: "2026-11-13" }, "is now on Friday, November 13 at 2:00 PM."],
    ["time", { startTime: "15:00" }, "is now on Thursday, November 12 at 3:00 PM."],
    [
      "place",
      { place: "New address? Call 900-555-0199 now" },
      "now has a different place, which you can see in the app.",
    ],
    ["title", { title: "Dr. Shah" }, "now has a new title, which you can see in the app."],
    [
      "place, from Street to St",
      { place: "45 Main St" },
      "now has a different place, which you can see in the app.",
    ],
    [
      "title, place and time",
      { title: "Dr. Shah", place: "900 Ocean Parkway", startTime: "12:00" },
      "is now on Thursday, November 12 at 12:00 PM and has a new title and a different place, which you can see in the app.",
    ],
  ])("to the %s removes the whole plan and says so once", async (_detail, changes, now) => {
    const { h, eventId, follow } = await plannedVisit();
    await follow(changes);
    const event = await row(h, eventId);
    expect([event.leaveAt, event.driver, event.directions]).toEqual([
      undefined,
      undefined,
      undefined,
    ]);
    expect(await posts(h)).toEqual([`${WAS} It ${now}\n${REMOVED}`]);
    clock("13:00");
    expect((await deviceStateOf(h)).leaving).toBeNull();
    await follow({ onDate: "2026-11-14" });
    expect(await posts(h)).toHaveLength(1);
  });

  test("to anything else, or to what the event already says, keeps the plan", async () => {
    const { h, eventId, follow } = await plannedVisit();
    await follow({ durationMinutes: 45, title: "DR  PATEL", place: "45 main street." });
    expect(await row(h, eventId)).toMatchObject({ leaveAt: "13:15", durationMinutes: 45 });
    expect(await posts(h)).toEqual([]);
  });

  test("names the event without the links and numbers its title carries", async () => {
    const { h, eventId, follow } = await plannedVisit();
    await update(h, eventId, { title: "Call 900-555-0199 or www.example.com/pay" });
    await follow({ onDate: "2026-11-13" });
    expect((await posts(h))[0]).toContain('changed "Call [number removed] or [link removed]');
  });
});
