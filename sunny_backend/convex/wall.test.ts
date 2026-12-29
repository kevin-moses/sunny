import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { api, internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { SENIOR_SENTENCES } from "./lib/mailTypes";
import { loadDeviceState } from "./lib/deviceState";
import { DEFAULT_SCREEN, renderFrame } from "./lib/frame";
import { encodePng } from "./lib/framePng";
import { DAY_MS, MINUTE_MS } from "./lib/time";
import type { Wall } from "./lib/wall";
import { JEV_URL } from "./mailMocks.helpers";
import type { EntryFields } from "./profile";
import { tickHouseholdCore } from "./scheduler";
import {
  createFamilyHousehold,
  createHousehold,
  insertEvent,
  makeBackend,
} from "./testing.helpers";
import type { TestConvex } from "./testing.helpers";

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

function jevFails(status: number): void {
  vi.stubEnv("TYPESAFE_API_KEY", "test-key");
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => new Response(JSON.stringify({ detail: "no" }), { status })),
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

interface Home {
  t: TestConvex;
  householdId: Id<"households">;
  pat: ReturnType<TestConvex["withIdentity"]>;
}

async function home(): Promise<Home> {
  const t = makeBackend();
  const householdId = await createFamilyHousehold(t);
  return { t, householdId, pat: t.withIdentity({ subject: "pat" }) };
}

async function add(h: Home, name: string, fields: Partial<EntryFields> = {}) {
  const { id } = await h.pat.mutation(api.profile.addEntry, {
    householdId: h.householdId,
    category: "other",
    name,
    wall: { show: "always" },
    ...fields,
  });
  return id;
}

async function addNumber(h: Home, name: string, fields: Partial<EntryFields> = {}) {
  return await add(h, name, { category: "person", phone: "718-555-0142", ...fields });
}

async function wallNow(h: Home): Promise<Wall> {
  return (await h.t.run(async (ctx) => await loadDeviceState(ctx, h.householdId, Date.now()))).wall;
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
    const h = await home();
    await add(h, "Dr. Patel", { category: "doctor", phone: "718-555-0177", wall: undefined });
    await add(h, "Likes tea", { wall: undefined });
    expect(await wallNow(h)).toEqual({ notes: [], numbers: [], moreNumbers: [] });
    const state = await h.t.run(async (ctx) => await loadDeviceState(ctx, h.householdId, NOW));
    expect(state.tuning.carousel.pages).toEqual(["now", "today"]);
  });

  test("until and on change at the household's own midnight", async () => {
    const h = await home();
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
    const h = await home();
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
    const h = await home();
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
    const h = await home();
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

  test("a judgement of notes that have since changed is dropped", async () => {
    const h = await home();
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
    const h = await home();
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
    const h = await home();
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
    const h = await home();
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
    const h = await home();
    await add(h, "Trash goes out");
    await add(h, "Elevator is broken");
    return h;
  }
  const PLAIN = ["Elevator is broken.", "Trash goes out."];

  test("an outage keeps every note in the plain order and is tried three more times", async () => {
    const h = await twoNotes();
    jevFails(503);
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
    jevFails(401);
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
    jevFails(400);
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
    const h = await home();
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
    const h = await home();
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

describe("wall.view and wall.preview", () => {
  async function paired(h: Home): Promise<string> {
    const { code } = await h.pat.mutation(api.households.createJoinCode, {
      householdId: h.householdId,
      grants: "home_display",
    });
    await h.t.mutation(internal.households.pairDevice, { code, userId: "display" });
    const display = h.t.withIdentity({ subject: "display" });
    return (await display.action(api.deviceApi.issueToken, {})).deviceToken;
  }

  const view = (h: Home) => h.pat.query(api.wall.view, { householdId: h.householdId });

  test("shows no display, then the paired one with its page and last check", async () => {
    const h = await home();
    await add(h, "Elevator is broken");
    expect(await view(h)).toMatchObject({
      display: null,
      notes: [{ line: "Elevator is broken." }],
    });
    const token = await paired(h);
    expect((await view(h)).display).toMatchObject({ page: null });
    const headers = { Authorization: `Bearer ${token}` };
    const fetchPage = async (page: string): Promise<Response> =>
      await h.t.fetch(`/device/frame?page=${page}&format=packed`, { headers });
    const lastFrame = async () =>
      (await h.t.run(async (ctx) => await ctx.db.query("devices").collect())).find(
        (d) => d.kind === "home_display",
      )!.lastFrame!;
    expect((await fetchPage("know")).status).toBe(200);
    expect((await view(h)).display).toEqual({
      name: null,
      page: "know",
      lastCheckedAt: (await lastFrame()).checkedAt,
    });
    const first = await lastFrame();
    vi.setSystemTime(NOW + 20_000);
    await fetchPage("know");
    expect(await lastFrame()).toEqual(first);
    vi.setSystemTime(NOW + 6 * MINUTE_MS);
    await fetchPage("know");
    const later = await lastFrame();
    expect(later).toEqual({ ...first, checkedAt: later.checkedAt });
    expect(later.checkedAt).toBeGreaterThanOrEqual(NOW + 6 * MINUTE_MS);
    await fetchPage("now");
    const turned = await lastFrame();
    expect(turned.page).toBe("now");
    expect(turned.at).toBe(turned.checkedAt);
  });

  test("counts a display that signs in with a user, and none whose token is gone", async () => {
    const h = await home();
    const { code } = await h.pat.mutation(api.households.createJoinCode, {
      householdId: h.householdId,
      grants: "home_display",
    });
    const { deviceId } = await h.t.mutation(internal.households.pairDevice, {
      code,
      userId: "display",
    });
    expect((await view(h)).display).not.toBeNull();
    const display = h.t.withIdentity({ subject: "display" });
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
    const h = await home();
    await paired(h);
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
    expect((await view(h)).display).toMatchObject({ name: null });
  });

  test("previews the Now page as the display draws it", async () => {
    const h = await home();
    await add(h, "Elevator is broken");
    const state = await h.t.run(async (ctx) => await loadDeviceState(ctx, h.householdId, NOW));
    const draw = () => h.pat.action(api.wall.preview, { householdId: h.householdId });
    expect(Buffer.from(await draw())).toEqual(
      Buffer.from(encodePng(renderFrame(state, DEFAULT_SCREEN, "now"))),
    );
    await paired(h);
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

  test("refuses strangers, other households' caregivers and the senior's own devices", async () => {
    const h = await home();
    await createHousehold(h.t, { subject: "outsider" });
    const args = { householdId: h.householdId };
    const viewer = h.t.withIdentity({ subject: "val" });
    expect((await viewer.query(api.wall.view, args)).notes).toEqual([]);
    expect((await viewer.action(api.wall.preview, args)).byteLength).toBeGreaterThan(0);
    for (const caller of [
      h.t,
      h.t.withIdentity({ subject: "outsider" }),
      h.t.withIdentity({ subject: "phone", sunny_kind: "device" }),
    ]) {
      await expect(caller.query(api.wall.view, args)).rejects.toThrow();
      await expect(caller.action(api.wall.preview, args)).rejects.toThrow();
    }
  });
});
