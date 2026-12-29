import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import type { EventChanges } from "./calendar";
import { loadDeviceState } from "./lib/deviceState";
import type { DeviceState } from "./lib/deviceState";
import { buildGoogleEvent, eventSyncPayload } from "./lib/googleEvent";
import { followOutsideChange } from "./lib/movedEvent";
import { addConnection, createFamilyHousehold, insertEvent, makeBackend } from "./testing.helpers";
import type { TestConvex } from "./testing.helpers";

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

interface Home {
  t: TestConvex;
  householdId: Id<"households">;
  pat: ReturnType<TestConvex["withIdentity"]>;
}

function clock(time: string): void {
  vi.setSystemTime(Date.parse(`${TODAY}T${time}:00-05:00`));
}

async function home(): Promise<Home> {
  const t = makeBackend();
  const householdId = await createFamilyHousehold(t);
  return { t, householdId, pat: t.withIdentity({ subject: "pat" }) };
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

async function state(h: Home): Promise<DeviceState> {
  return await h.t.run(async (ctx) => await loadDeviceState(ctx, h.householdId, Date.now()));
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
    const h = await home();
    await add(h);
    const versions: string[] = [];
    for (const [time, shown] of [
      ["12:14", false],
      ["12:15", true],
      ["13:59", true],
      ["14:00", false],
    ] as const) {
      clock(time);
      const { leaving, displayVersion } = await state(h);
      expect(leaving !== null, time).toBe(shown);
      versions.push(displayVersion);
    }
    expect(versions[1]).not.toBe(versions[0]);
    expect(versions[2]).toBe(versions[1]);
    expect(versions[3]).not.toBe(versions[2]);
  });

  test("carries the caregiver's words, with clock times", async () => {
    const h = await home();
    await add(h);
    clock("13:00");
    expect((await state(h)).leaving).toMatchObject({
      label: "Dr. Patel",
      time: "2:00",
      leaveAt: "1:15",
      driver: "Sarah",
      place: "45 Main Street",
      directions: [],
    });
  });

  test("goes at once when the event is cancelled, and gives the frame a new ETag", async () => {
    const h = await home();
    const { code } = await h.pat.mutation(api.households.createJoinCode, {
      householdId: h.householdId,
      grants: "home_display",
    });
    await h.t.mutation(internal.households.pairDevice, { code, userId: "display" });
    const { deviceToken } = await h.t
      .withIdentity({ subject: "display" })
      .action(api.deviceApi.issueToken, {});
    const etag = async () =>
      (
        await h.t.fetch("/device/frame?page=now&format=packed", {
          headers: { Authorization: `Bearer ${deviceToken}` },
        })
      ).headers.get("ETag");
    const { eventId } = await add(h);
    clock("12:14");
    const before = await etag();
    clock("12:15");
    const open = await etag();
    expect(open).not.toBe(before);
    await h.pat.mutation(api.calendar.cancelEvent, { householdId: h.householdId, eventId });
    expect((await state(h)).leaving).toBeNull();
    expect(await etag()).not.toBe(open);
  });

  test("shows every date of a repeating event", async () => {
    const h = await home();
    await add(h, { repeatDays: [4] });
    clock("13:00");
    expect((await state(h)).leaving?.localDate).toBe(TODAY);
    vi.setSystemTime(Date.parse("2026-11-19T18:00:00Z"));
    expect((await state(h)).leaving?.localDate).toBe("2026-11-19");
  });

  test("wall.view tells the caregiver app what the left card shows", async () => {
    const h = await home();
    await add(h);
    const view = () => h.pat.query(api.wall.view, { householdId: h.householdId });
    expect((await view()).leaving).toBeNull();
    clock("12:15");
    expect((await view()).leaving).toMatchObject({ label: "Dr. Patel", leaveAt: "1:15" });
  });
});

describe("the visit's note", () => {
  test("is first until the card shows the visit, and again while a due task holds the card", async () => {
    const h = await home();
    const entry = async (name: string, category: "other" | "doctor", wall: boolean) =>
      await h.pat.mutation(api.profile.addEntry, {
        householdId: h.householdId,
        category,
        name,
        ...(wall ? { wall: { show: "always" as const } } : {}),
      });
    await entry("Dr. Patel", "doctor", false);
    await entry("Bring your list to Dr. Patel", "other", true);
    await entry("The elevator is broken", "other", true);
    await add(h);
    const first = async () => (await state(h)).wall.notes[0]!.line;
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
    expect((await state(h)).leaving).toBeNull();
    expect(await first()).toBe("Bring your list to Dr. Patel.");
    clock("15:00");
    expect(await first()).toBe("The elevator is broken.");
  });
});

describe("storing the fields", () => {
  test("keeps them, clears each with null and refuses what the panel cannot draw", async () => {
    const h = await home();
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
    const h = await home();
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
      const h = await home();
      const { eventId } = await add(h);
      expect(await update(h, eventId, { startTime })).toMatchObject({
        leaveAt: null,
        driver: "Sarah",
        removedLeaveAt: "13:15",
      });
      const audits = await h.t.run(async (ctx) => await ctx.db.query("auditLog").collect());
      expect(audits.at(-1)!.detail).toMatchObject({ removedLeaveAt: "13:15" });
      clock("12:30");
      expect((await state(h)).leaving).toBeNull();
    },
  );

  test("keeps it on another date at the same time, and takes a new one sent with the move", async () => {
    const h = await home();
    const { eventId } = await add(h);
    expect(await update(h, eventId, { onDate: "2026-11-13", startTime: "14:00" })).toMatchObject({
      leaveAt: "13:15",
      removedLeaveAt: null,
    });
    expect(await update(h, eventId, { startTime: "16:00", leaveAt: "15:15" })).toMatchObject({
      leaveAt: "15:15",
      removedLeaveAt: null,
    });
  });

  test("tells the caregivers in chat when the change came from a calendar or an email", async () => {
    const h = await home();
    const { eventId } = await add(h);
    const follow = async (changes: EventChanges) =>
      await h.t.run(async (ctx) => {
        const household = (await ctx.db.get(h.householdId))!;
        await followOutsideChange(ctx, { kind: "agent" }, household, eventId, changes, Date.now());
      });
    await follow({ place: "50 Main Street" });
    expect(await posts(h)).toEqual([]);
    await follow({ onDate: "2026-11-13", startTime: "15:00" });
    expect(await posts(h)).toEqual([
      "Dr. Patel is now on Friday, November 13 at 3:00 PM, so Sunny removed its old leave time, 1:15 PM. The display won't show when to leave until you tell Sunny the new time.",
    ]);
    expect((await row(h, eventId)).leaveAt).toBeUndefined();
  });
});
