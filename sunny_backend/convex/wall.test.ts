import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { SENIOR_SENTENCES } from "./lib/mailTypes";
import { loadDeviceState } from "./lib/deviceState";
import { DEFAULT_SCREEN, renderFrame } from "./lib/frame";
import { encodePng } from "./lib/framePng";
import { DAY_MS, MINUTE_MS } from "./lib/time";
import type { Wall } from "./lib/wall";
import { JEV_URL, jevSays } from "./mailMocks.helpers";
import type { EntryFields } from "./profile";
import { tickHouseholdCore } from "./scheduler";
import {
  addEntry,
  createHousehold,
  deviceStateOf,
  familyHome,
  insertEvent,
  pairDisplay,
  pairFetchingDisplay,
} from "./testing.helpers";
import type { Home } from "./testing.helpers";

const NOW = Date.parse("2026-11-12T15:00:00Z");
const TODAY = "2026-11-12";
const TOMORROW = "2026-11-13";
const MIDNIGHT = Date.parse("2026-11-13T05:00:00Z");

interface JevState {
  today: { schedule?: string[] };
  notes: Record<string, { text: string }>;
}

const asked: JevState[] = [];

function scores(byText: Record<string, number>): void {
  vi.stubEnv("TYPESAFE_API_KEY", "test-key");
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      if (String(url) !== JEV_URL) throw new Error(`unexpected fetch ${String(url)}`);
      const { state, model } = JSON.parse(String(init?.body)) as { state: JevState; model: string };
      asked.push(state);
      const answers = Object.fromEntries(
        Object.entries(state.notes).map(([name, note]) => {
          const key = Object.keys(byText).find((text) => note.text.startsWith(text));
          return [name, { type: "noul", noul: key === undefined ? 0.01 : byText[key] }];
        }),
      );
      const usage = { input_tokens: 100, output_tokens: 5 };
      return new Response(JSON.stringify({ model, answers, usage }), {
        headers: { "content-type": "application/json" },
      });
    }),
  );
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  asked.length = 0;
  scores({});
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

async function add(h: Home, name: string, fields: Partial<EntryFields> = {}) {
  return await addEntry(h, name, { wall: { show: "always" }, ...fields });
}

async function addNumber(h: Home, name: string, fields: Partial<EntryFields> = {}) {
  return await add(h, name, { category: "person", phone: "718-555-0142", ...fields });
}

async function wallNow(h: Home): Promise<Wall> {
  return (await deviceStateOf(h)).wall;
}

async function lines(h: Home): Promise<string[]> {
  return (await wallNow(h)).notes.map((note) => note.line);
}

async function slots(h: Home): Promise<[number, string][]> {
  return (await wallNow(h)).numbers.map((n) => [n.slot, n.name]);
}

async function settle(h: Home): Promise<void> {
  await h.t.finishAllScheduledFunctions(vi.runAllTimers);
}

async function ranking(h: Home): Promise<Doc<"wallRankings">> {
  return (await h.t.run(async (ctx) => await ctx.db.query("wallRankings").unique()))!;
}

async function judge(h: Home, attempt = 1): Promise<string> {
  const { fingerprint } = await ranking(h);
  if (fingerprint === null) throw new Error("Nothing to judge");
  return await h.t.action(internal.wall.judge, {
    householdId: h.householdId,
    fingerprint,
    attempt,
  });
}

async function judgesWaiting(h: Home): Promise<{ attempt: number; inMinutes: number }[]> {
  return await h.t.run(async (ctx) =>
    (await ctx.db.system.query("_scheduled_functions").collect())
      .filter((row) => row.state.kind === "pending" && row.name.includes("wall"))
      .flatMap((row) => {
        const [args] = row.args as [{ attempt?: number }];
        return args.attempt === undefined
          ? []
          : [
              {
                attempt: args.attempt,
                inMinutes: Math.round((row.scheduledTime - Date.now()) / MINUTE_MS),
              },
            ];
      }),
  );
}

describe("what is on the wall", () => {
  test("an entry is on no wall unless a caregiver put it there", async () => {
    const h = await familyHome();
    await add(h, "Dr. Patel", { category: "doctor", phone: "718-555-0177", wall: undefined });
    await add(h, "Likes tea", { wall: undefined });
    expect(await wallNow(h)).toEqual({ notes: [], numbers: [], moreNumbers: [] });
    const state = await h.t.run(async (ctx) => await loadDeviceState(ctx, h.householdId, NOW));
    expect(state.tuning.carousel.pages).toEqual(["now", "today"]);
  });

  test("the device state reads the day's tables once each", async () => {
    const h = await familyHome();
    await insertEvent(h.t, h.householdId, { title: "Lunch", startsOn: TODAY, startTime: "13:00" });
    await add(h, "Elevator is broken");
    await add(h, "Trash goes out");
    const reads: string[] = [];
    const state = await h.t.run(async (ctx) => {
      const query: typeof ctx.db.query = (table) => {
        reads.push(table);
        return ctx.db.query(table);
      };
      const db = { ...ctx.db, get: ctx.db.get.bind(ctx.db), query };
      return await loadDeviceState({ ...ctx, db }, h.householdId, NOW);
    });
    expect(state.wall.notes).toHaveLength(2);
    for (const table of ["events", "lifeProfileEntries", "seniorNotes", "wallRankings"]) {
      expect(
        reads.filter((read) => read === table),
        table,
      ).toHaveLength(1);
    }
  });

  test("until and on change at the household's own midnight", async () => {
    const h = await familyHome();
    await add(h, "Until today", { wall: { show: "until", date: TODAY } });
    await add(h, "On tomorrow", { wall: { show: "on", date: TOMORROW } });
    vi.setSystemTime(MIDNIGHT - 1);
    expect(await lines(h)).toEqual(["Until today."]);
    vi.setSystemTime(MIDNIGHT);
    expect(await lines(h)).toEqual(["On tomorrow."]);
    vi.setSystemTime(MIDNIGHT + DAY_MS);
    expect(await lines(h)).toEqual([]);
  });

  test("shows package and prescription news once each, and never a personal email", async () => {
    const h = await familyHome();
    await h.t.run(async (ctx) => {
      const mailItemId = await ctx.db.insert("mailItems", {
        householdId: h.householdId,
        account: "mom@example.com",
        gmailId: "g1",
        state: "done",
        attempt: 1,
      });
      const { package_coming, personal_note } = SENIOR_SENTENCES;
      for (const text of [package_coming, package_coming, personal_note]) {
        await ctx.db.insert("seniorNotes", {
          householdId: h.householdId,
          mailItemId,
          text,
          receivedAt: NOW - MINUTE_MS,
          expiresAt: MIDNIGHT,
        });
      }
    });
    const text = SENIOR_SENTENCES.package_coming;
    expect((await wallNow(h)).notes).toEqual([{ id: expect.any(String), line: text, full: text }]);
  });
});

describe("ranking the notes", () => {
  test("Sunny's judgement orders the notes, and today's schedule is part of it", async () => {
    const h = await familyHome();
    await insertEvent(h.t, h.householdId, {
      title: "Lunch club",
      startsOn: TODAY,
      startTime: "12:00",
    });
    await add(h, "Trash goes out");
    await add(h, "Elevator is broken");
    await add(h, "Birthday on Friday");
    expect(await lines(h)).toEqual([
      "Birthday on Friday.",
      "Elevator is broken.",
      "Trash goes out.",
    ]);
    scores({ Elevator: 0.9, Trash: 0.7, Birthday: 0.2 });
    await settle(h);
    expect(await lines(h)).toEqual([
      "Elevator is broken.",
      "Trash goes out.",
      "Birthday on Friday.",
    ]);
    expect(asked.at(-1)!.today.schedule).toEqual(["Lunch club"]);
  });

  test("asks once for the same notes, and again when a note or the day's plan changes", async () => {
    const h = await familyHome();
    await add(h, "Trash goes out");
    expect(await settle(h).then(() => asked)).toHaveLength(0);
    const elevator = await add(h, "Elevator is broken");
    await settle(h);
    expect(asked).toHaveLength(1);
    await add(h, "Likes tea", { wall: undefined });
    await settle(h);
    expect(asked).toHaveLength(1);
    await h.pat.mutation(api.profile.updateEntry, {
      householdId: h.householdId,
      entryId: elevator,
      details: "Use the stairs",
    });
    await settle(h);
    expect(asked).toHaveLength(2);
    await h.pat.mutation(api.calendar.addEvent, {
      householdId: h.householdId,
      title: "Lunch club",
      onDate: TODAY,
      startTime: "13:00",
    });
    await settle(h);
    expect(asked).toHaveLength(3);
    expect(asked[2]!.today.schedule).toEqual(["Lunch club"]);
  });

  test("an entry that is on no wall before or after a change refreshes nothing", async () => {
    const h = await familyHome();
    const entryId = await addEntry(h, "Likes tea");
    const args = { householdId: h.householdId, entryId };
    await h.pat.mutation(api.profile.updateEntry, { ...args, details: "With milk" });
    const rankings = () => h.t.run(async (ctx) => await ctx.db.query("wallRankings").collect());
    expect(await rankings()).toEqual([]);
    await h.pat.mutation(api.profile.updateEntry, { ...args, wall: { show: "always" } });
    expect(await rankings()).toHaveLength(1);
  });

  test("a judgement of notes that have since changed is dropped", async () => {
    const h = await familyHome();
    await add(h, "Trash goes out");
    const id = await add(h, "Elevator is broken");
    const { fingerprint } = await ranking(h);
    await h.pat.mutation(api.profile.removeEntry, { householdId: h.householdId, entryId: id });
    await add(h, "Birthday on Friday");
    const args = { householdId: h.householdId, fingerprint: fingerprint!, attempt: 1 };
    expect(await h.t.action(internal.wall.judge, args)).toBe("stale");
    expect(asked).toHaveLength(0);
  });

  test("the first tick of a new local day judges again, and later ticks do not", async () => {
    const h = await familyHome();
    await add(h, "Trash goes out");
    await add(h, "Elevator is broken");
    scores({ Trash: 0.9 });
    await judge(h);
    expect(await lines(h)).toEqual(["Trash goes out.", "Elevator is broken."]);
    const tick = () =>
      h.t.run(async (ctx) => await tickHouseholdCore(ctx, h.householdId, Date.now()));
    vi.setSystemTime(MIDNIGHT);
    expect(await lines(h)).toEqual(["Elevator is broken.", "Trash goes out."]);
    await tick();
    const first = await ranking(h);
    expect(first).toMatchObject({ localDate: TOMORROW, scores: [] });
    const waiting = (await judgesWaiting(h)).length;
    await tick();
    expect((await judgesWaiting(h)).length).toBe(waiting);
    expect(await judge(h)).toBe("saved");
    expect(await lines(h)).toEqual(["Trash goes out.", "Elevator is broken."]);
  });

  test("a note about today's doctor goes above a higher score", async () => {
    const h = await familyHome();
    await add(h, "Dr. Patel", { category: "doctor", wall: undefined });
    await add(h, "Bring your list to Dr. Patel");
    await add(h, "Elevator is broken");
    scores({ Elevator: 0.99, Bring: 0.01 });
    await judge(h);
    expect(await lines(h)).toEqual(["Elevator is broken.", "Bring your list to Dr. Patel."]);
    await insertEvent(h.t, h.householdId, {
      title: "Checkup with Dr. Patel",
      startsOn: TODAY,
      startTime: "16:00",
    });
    expect(await lines(h)).toEqual(["Bring your list to Dr. Patel.", "Elevator is broken."]);
  });

  test("a paused household sends nothing to Jev and keeps its notes; resuming asks", async () => {
    const h = await familyHome();
    const paused = (backgroundPaused: boolean) =>
      h.pat.mutation(api.households.update, { householdId: h.householdId, backgroundPaused });
    await paused(true);
    await add(h, "Trash goes out");
    await add(h, "Elevator is broken");
    await settle(h);
    expect(asked).toHaveLength(0);
    expect(await lines(h)).toEqual(["Elevator is broken.", "Trash goes out."]);
    await paused(false);
    await settle(h);
    expect(asked).toHaveLength(1);
  });
});

describe("when Jev fails", () => {
  async function twoNotes(): Promise<Home> {
    const h = await familyHome();
    await add(h, "Trash goes out");
    await add(h, "Elevator is broken");
    return h;
  }
  const PLAIN = ["Elevator is broken.", "Trash goes out."];

  test("an outage keeps every note in the plain order and is tried three more times", async () => {
    const h = await twoNotes();
    jevSays({ status: 503 });
    for (const [attempt, wait] of [
      [1, 1],
      [2, 5],
      [3, 30],
    ] as const) {
      const judged = judge(h, attempt);
      await vi.advanceTimersByTimeAsync(2000);
      expect(await judged).toBe("retrying");
      expect(await judgesWaiting(h)).toContainEqual({ attempt: attempt + 1, inMinutes: wait });
    }
    const last = judge(h, 4);
    await vi.advanceTimersByTimeAsync(2000);
    expect(await last).toBe("gave_up");
    expect(await lines(h)).toEqual(PLAIN);
  });

  test("a rejected key opens the jev hold, and the judgement waits for the probe", async () => {
    const h = await twoNotes();
    jevSays({ status: 401 });
    expect(await judge(h)).toBe("held");
    const hold = await h.t.run(async (ctx) => await ctx.db.query("serviceHolds").unique());
    expect(hold).toMatchObject({ service: "jev", open: true });
    expect(await judgesWaiting(h)).toContainEqual({ attempt: 1, inMinutes: 15 });
    scores({ Trash: 0.9 });
    expect(await judge(h)).toBe("held");
    expect(asked).toHaveLength(0);
    expect(await lines(h)).toEqual(PLAIN);
    vi.setSystemTime(NOW + 16 * MINUTE_MS);
    expect(await judge(h)).toBe("saved");
    const closed = await h.t.run(async (ctx) => await ctx.db.query("serviceHolds").unique());
    expect(closed!.open).toBe(false);
    expect(await lines(h)).toEqual(["Trash goes out.", "Elevator is broken."]);
  });

  test("a failure keeps the scores of the notes that were already judged that day", async () => {
    const h = await twoNotes();
    scores({ Trash: 0.9, Elevator: 0.3 });
    await judge(h);
    await add(h, "Birthday on Friday");
    jevSays({ status: 400 });
    expect(await judge(h)).toBe("gave_up");
    expect((await lines(h)).filter((line) => line !== "Birthday on Friday.")).toEqual([
      "Trash goes out.",
      "Elevator is broken.",
    ]);
    expect(await lines(h)).toHaveLength(3);
  });
});

describe("the two numbers on Now", () => {
  test("Sunny's choice stays all day; a removal takes effect at once and moves nothing", async () => {
    const h = await familyHome();
    await addNumber(h, "Plumber", { category: "other" });
    const linda = await addNumber(h, "Linda");
    expect(await slots(h)).toEqual([
      [1, "Plumber"],
      [2, "Linda"],
    ]);
    await addNumber(h, "Dr. Patel", { category: "doctor" });
    expect(await slots(h)).toEqual([
      [1, "Plumber"],
      [2, "Linda"],
    ]);
    expect((await wallNow(h)).moreNumbers.map((n) => n.name)).toEqual(["Dr. Patel"]);
    await h.pat.mutation(api.profile.updateEntry, {
      householdId: h.householdId,
      entryId: linda,
      wall: null,
    });
    expect((await slots(h))[0]).toEqual([1, "Plumber"]);
    expect((await slots(h))[1]).toEqual([2, "Dr. Patel"]);
  });

  test("a pin takes effect at once, and pinning again makes it the most recent", async () => {
    const h = await familyHome();
    const ids = {
      sarah: await addNumber(h, "Sarah"),
      patel: await addNumber(h, "Dr. Patel", { category: "doctor" }),
      linda: await addNumber(h, "Linda"),
    };
    const pin = async (entryId: Id<"lifeProfileEntries">) => {
      vi.setSystemTime(Date.now() + 1000);
      await h.pat.mutation(api.profile.updateEntry, {
        householdId: h.householdId,
        entryId,
        nowPin: { from: TODAY, to: null },
      });
      return new Set((await slots(h)).map(([, name]) => name));
    };
    expect(await pin(ids.linda)).toContain("Linda");
    expect(await pin(ids.sarah)).toEqual(new Set(["Linda", "Sarah"]));
    expect(await pin(ids.patel)).toEqual(new Set(["Sarah", "Dr. Patel"]));
    expect(await pin(ids.linda)).toEqual(new Set(["Dr. Patel", "Linda"]));
  });
});

describe("wall.view and the preview", () => {
  const view = (h: Home) => h.pat.query(api.wall.view, { householdId: h.householdId });

  const fetches = (h: Home) =>
    h.t.run(async (ctx) => await ctx.db.query("displayFetches").collect());

  test("says where each entry is, and what the Now page holds", async () => {
    const h = await familyHome();
    const names = ["Four", "Three", "Two", "One"];
    const notes: string[] = [];
    for (const name of names) {
      notes.push(await add(h, name));
      vi.setSystemTime(Date.now() + 1000);
    }
    const numbers: string[] = [];
    for (const name of ["A", "B", "C", "D", "E"]) numbers.push(await addNumber(h, name));
    const { places, nowPage, moreNumbers } = await view(h);
    expect(notes.map((id) => places[id])).toEqual([
      "good_to_know_page",
      "now_page",
      "now_page",
      "now_page",
    ]);
    expect(numbers.map((id) => places[id])).toEqual([
      "now_page",
      "now_page",
      "good_to_know_page",
      "good_to_know_page",
      "no_room",
    ]);
    expect(moreNumbers.map((n) => n.name)).toEqual(["C", "D", "E"]);
    expect(nowPage).toMatchObject({
      header: "Thursday morning",
      card: { kind: "clear", allDone: true },
      next: null,
      notes: ["One.", "Two.", "Three."],
      numbers: [{ name: "A" }, { name: "B" }],
    });
  });

  test("a display that never fetched has no check, is not offline and waits for no change", async () => {
    const h = await familyHome();
    expect((await view(h)).display).toBeNull();
    await pairFetchingDisplay(h);
    await add(h, "Elevator is broken");
    vi.setSystemTime(NOW + DAY_MS);
    expect((await view(h)).display).toEqual({
      lastCheckedAt: null,
      offline: false,
      changePending: false,
    });
  });

  test("a change is pending until the next fetch, and turning a page is no change", async () => {
    const h = await familyHome();
    const { fetchPage } = await pairFetchingDisplay(h);
    const pending = async () => (await view(h)).display!.changePending;
    expect((await fetchPage("now")).status).toBe(200);
    expect(await pending()).toBe(false);
    await add(h, "Elevator is broken");
    expect(await pending()).toBe(true);
    await fetchPage("know");
    expect(await pending()).toBe(false);
    await fetchPage("today");
    expect(await pending()).toBe(false);
  });

  test("a fetch is stored for a new version or after the interval, never for a page alone", async () => {
    const h = await familyHome();
    const { fetchPage } = await pairFetchingDisplay(h);
    await fetchPage("now");
    const first = await fetches(h);
    expect(first).toHaveLength(1);
    vi.setSystemTime(NOW + 20_000);
    await fetchPage("know");
    expect(await fetches(h)).toEqual(first);
    await add(h, "Elevator is broken");
    await fetchPage("know");
    const [changed] = await fetches(h);
    expect(changed!.displayVersion).not.toBe(first[0]!.displayVersion);
    vi.setSystemTime(NOW + 6 * MINUTE_MS);
    await fetchPage("know");
    const later = await fetches(h);
    expect(later).toEqual([{ ...changed!, checkedAt: later[0]!.checkedAt }]);
    expect(later[0]!.checkedAt).toBeGreaterThanOrEqual(NOW + 6 * MINUTE_MS);
    expect((await view(h)).display!.lastCheckedAt).toBe(later[0]!.checkedAt);
  });

  test("the display is offline once its last check is more than ten minutes old", async () => {
    const h = await familyHome();
    const { fetchPage } = await pairFetchingDisplay(h);
    await fetchPage("now");
    const checked = (await view(h)).display!.lastCheckedAt!;
    for (const [after, offline] of [
      [10 * MINUTE_MS, false],
      [10 * MINUTE_MS + 1, true],
    ] as const) {
      vi.setSystemTime(checked + after);
      expect((await view(h)).display!.offline).toBe(offline);
    }
    await fetchPage("now");
    expect((await view(h)).display!.offline).toBe(false);
  });

  test("removing the display or its token removes the stored fetch", async () => {
    const h = await familyHome();
    const { deviceId, fetchPage } = await pairFetchingDisplay(h);
    const args = { householdId: h.householdId, deviceId };
    await fetchPage("now");
    expect(await fetches(h)).toHaveLength(1);
    await h.pat.mutation(api.households.revokeDeviceToken, args);
    expect(await fetches(h)).toEqual([]);
    await h.t.run(
      async (ctx) =>
        await ctx.db.insert("displayFetches", { deviceId, displayVersion: "v", checkedAt: NOW }),
    );
    await h.pat.mutation(api.households.removeDevice, args);
    expect(await fetches(h)).toEqual([]);
  });

  test("counts a display that signs in with a user, and none whose token is gone", async () => {
    const h = await familyHome();
    const { deviceId, display } = await pairDisplay(h);
    expect((await view(h)).display).not.toBeNull();
    const { deviceToken } = await display.action(api.deviceApi.issueToken, {});
    expect((await view(h)).display).not.toBeNull();
    await h.t.fetch("/device/state", { headers: { Authorization: `Bearer ${deviceToken}` } });
    await display.mutation(api.deviceApi.revokeOwnToken, {});
    expect((await view(h)).display).toBeNull();
    await display.action(api.deviceApi.issueToken, {});
    expect((await view(h)).display).not.toBeNull();
    await h.pat.mutation(api.households.revokeDeviceToken, {
      householdId: h.householdId,
      deviceId,
    });
    expect((await view(h)).display).toBeNull();
  });

  test("prefers a display that can fetch to a revoked one seen later", async () => {
    const h = await familyHome();
    await pairFetchingDisplay(h);
    await h.t.run(async (ctx) => {
      await ctx.db.insert("devices", {
        householdId: h.householdId,
        userId: "old",
        kind: "home_display",
        name: "Old display",
        pairedAt: NOW,
        lastSeenAt: NOW + MINUTE_MS,
        tokenRevokedAt: NOW,
      });
    });
    expect((await view(h)).display).toMatchObject({ lastCheckedAt: null });
  });

  test("previews the Now page as the display draws it", async () => {
    const h = await familyHome();
    await add(h, "Elevator is broken");
    const state = await h.t.run(async (ctx) => await loadDeviceState(ctx, h.householdId, NOW));
    const draw = async () => {
      const { householdId } = h;
      const { png, page } = await h.pat.action(api.deviceFrame.preview, { householdId });
      expect(page).toEqual((await view(h)).nowPage);
      return png;
    };
    expect(Buffer.from(await draw())).toEqual(
      Buffer.from(encodePng(renderFrame(state, DEFAULT_SCREEN, "now"))),
    );
    await pairFetchingDisplay(h);
    const screen = { width: 800, height: 480, greys: 2 };
    await h.t.run(async (ctx) => {
      const device = (await ctx.db.query("devices").collect()).find(
        (d) => d.kind === "home_display",
      )!;
      await ctx.db.patch(device._id, { screen });
    });
    expect(Buffer.from(await draw())).toEqual(
      Buffer.from(encodePng(renderFrame(state, screen, "now"))),
    );
  });

  test("the preview's page has no Next up when the leaving card has no room for it", async () => {
    const h = await familyHome();
    const event = { startsOn: TODAY, startTime: "11:00", leaveAt: "10:30", driver: "Sarah" };
    const eventId = await insertEvent(h.t, h.householdId, { title: "The mall", ...event });
    await insertEvent(h.t, h.householdId, { title: "Lunch", startsOn: TODAY, startTime: "13:00" });
    const { householdId } = h;
    const next = async () =>
      (await h.pat.action(api.deviceFrame.preview, { householdId })).page.next;
    expect(await next()).toBe("Lunch at 1:00");
    const directions = Array.from(
      { length: 3 },
      () => "Walk to the corner of Main Street and turn",
    );
    await h.t.run(async (ctx) => await ctx.db.patch(eventId, { directions }));
    expect(await next()).toBeNull();
    expect((await view(h)).nowPage.next).toBe("Lunch at 1:00");
  });

  test("refuses strangers, other households' caregivers and the senior's own devices", async () => {
    const h = await familyHome();
    await createHousehold(h.t, { subject: "outsider" });
    const args = { householdId: h.householdId };
    const viewer = h.t.withIdentity({ subject: "val" });
    expect((await viewer.query(api.wall.view, args)).notes).toEqual([]);
    const { png } = await viewer.action(api.deviceFrame.preview, args);
    expect(png.byteLength).toBeGreaterThan(0);
    for (const caller of [
      h.t,
      h.t.withIdentity({ subject: "outsider" }),
      h.t.withIdentity({ subject: "phone", sunny_kind: "device" }),
    ]) {
      await expect(caller.query(api.wall.view, args)).rejects.toThrow();
      await expect(caller.action(api.deviceFrame.preview, args)).rejects.toThrow();
    }
  });
});
