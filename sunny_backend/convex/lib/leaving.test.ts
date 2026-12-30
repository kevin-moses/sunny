import { describe, expect, it } from "vitest";
import type { DayEvent, DeviceState } from "./deviceState";
import { MAX_DIRECTION, MAX_DRIVER } from "./eventLimits";
import { DEFAULT_SCREEN, buildFrameModel, frameEtag, nowCardGeometry, renderFrame } from "./frame";
import type { FrameModel, Screen } from "./frame";
import {
  FRAME_SCREENS,
  MALL,
  PATEL,
  at,
  dayState,
  fixtureEvent,
  fixtureTask,
  leavingAt,
  longest,
} from "./frameFixtures.helpers";
import { LEAVE_CARD_LEAD_MS, cleanDirections, leavingEvent, requireLeaveAt } from "./leaving";
import { expandOccurrences, occurrenceJson } from "./occurrences";
import { MINUTE_MS, zonedInstant } from "./time";
import type { Doc } from "../_generated/dataModel";

const NY = "America/New_York";

function shownAt(time: string, ...events: DayEvent[]): string | null {
  return dayState(time, { eventsToday: events }).leaving?.label ?? null;
}

function nowPage(state: DeviceState): Extract<FrameModel, { page: "now" }> {
  const model = buildFrameModel(state, "now");
  if (model.page !== "now") throw new Error("not the Now page");
  return model;
}

describe("the leaving window", () => {
  it("opens 60 minutes before the leave time and closes when the event starts", () => {
    expect(LEAVE_CARD_LEAD_MS).toBe(60 * MINUTE_MS);
    expect(shownAt("12:14", MALL)).toBeNull();
    expect(shownAt("12:15", MALL)).toBe("Meet Linda at Kings Plaza");
    expect(shownAt("13:15", MALL)).toBe("Meet Linda at Kings Plaza");
    expect(shownAt("13:59", MALL)).toBe("Meet Linda at Kings Plaza");
    expect(shownAt("14:00", MALL)).toBeNull();
  });

  it("is exact to the millisecond", () => {
    const show = (now: number) => leavingEvent([MALL], [], NY, now) !== null;
    expect([show(at("12:15") - 1), show(at("12:15"))]).toEqual([false, true]);
    expect([show(at("14:00") - 1), show(at("14:00"))]).toEqual([true, false]);
  });

  it("changes displayVersion and the frame's ETag at both edges and not between them", () => {
    const seen = ["12:14", "12:15", "13:30", "13:59", "14:00"].map((time) => {
      const state = dayState(time, { eventsToday: [MALL] });
      return [
        state.displayVersion,
        frameEtag(buildFrameModel(state, "now"), DEFAULT_SCREEN, "png"),
      ];
    });
    for (const part of [0, 1]) {
      const [before, open, mid, last, after] = seen.map((s) => s[part]);
      expect(open).not.toBe(before);
      expect([mid, last]).toEqual([open, open]);
      expect(after).not.toBe(last);
    }
  });

  it("never shows an event without a leave time, whatever else is set", () => {
    expect(shownAt("13:00", { ...MALL, leaveAt: null, driver: "Sarah" })).toBeNull();
  });

  it("opens on the evening before for a leave time just after midnight", () => {
    const flight = leavingAt("00:30", fixtureEvent("f", "02:00", "Airport", null, "2026-11-08"));
    const label = (time: string) => dayState(time, { upcoming: [flight] }).leaving?.label ?? null;
    expect([label("23:29"), label("23:30")]).toEqual([null, "Airport"]);
  });

  it("shows the earlier leave time of two outings, then the other once the first has started", () => {
    const bank = leavingAt("13:30", fixtureEvent("bank", "13:45", "The bank", null));
    const mall = { ...MALL, startsAt: at("13:40"), startTime: "13:40" };
    expect(shownAt("13:00", bank, mall)).toBe(MALL.label);
    expect(shownAt("13:00", mall, bank)).toBe(MALL.label);
    expect(shownAt("13:40", bank, mall)).toBe("The bank");
  });
});

describe("daylight saving days", () => {
  const onDay = (date: string, leaveAt: string, startTime: string): DayEvent =>
    leavingAt(leaveAt, {
      ...fixtureEvent("e", startTime, "Early flight", null, date),
    });
  const open = (event: DayEvent, iso: string): boolean =>
    leavingEvent([event], [], NY, Date.parse(iso)) !== null;

  it("counts 60 real minutes across the spring change", () => {
    const event = onDay("2027-03-14", "03:15", "04:00");
    expect(open(event, "2027-03-14T06:14:00Z")).toBe(false);
    expect(open(event, "2027-03-14T06:15:00Z")).toBe(true);
    expect(open(event, "2027-03-14T07:59:00Z")).toBe(true);
    expect(open(event, "2027-03-14T08:00:00Z")).toBe(false);
  });

  it("counts 60 real minutes across the autumn change", () => {
    const event = onDay("2026-11-01", "02:15", "03:00");
    expect(open(event, "2026-11-01T06:14:00Z")).toBe(false);
    expect(open(event, "2026-11-01T06:15:00Z")).toBe(true);
    expect(open(event, "2026-11-01T07:59:00Z")).toBe(true);
    expect(open(event, "2026-11-01T08:00:00Z")).toBe(false);
  });

  it("keeps the wall-clock time of a repeating event on both sides of a change", () => {
    const row = {
      _id: "yoga",
      _creationTime: 0,
      title: "Yoga",
      startsOn: "2027-03-07",
      startTime: "14:00",
      leaveAt: "13:15",
      directions: ["Take the B12 bus."],
      repeatDays: [7],
      createdVia: "caregiver",
    } as unknown as Doc<"events">;
    const week = expandOccurrences([row], NY, "2027-03-07", "2027-03-14").map(occurrenceJson);
    expect(week).toHaveLength(2);
    for (const date of ["2027-03-07", "2027-03-14"]) {
      const opensAt = zonedInstant(date, "12:15", NY);
      expect(leavingEvent(week, [], NY, opensAt - 1)).toBeNull();
      expect(leavingEvent(week, [], NY, opensAt)).toMatchObject({
        localDate: date,
        leaveAt: "13:15",
        directions: ["Take the B12 bus."],
      });
    }
  });
});

describe("what takes the left card", () => {
  const withTask = (state: string, more: object = {}): DeviceState =>
    dayState("13:00", {
      tasks: [fixtureTask("pills", "12:55", "Midday pills", { state, ...more })],
      eventsToday: [MALL],
    });

  it.each(["due", "escalated"])("a task that is %s comes first", (state) => {
    const day = withTask(state);
    expect(day.leaving).toBeNull();
    expect(nowPage(day).now).toMatchObject({ kind: "task", label: "Midday pills" });
    expect(nowPage(day).next?.title).toBe(MALL.label);
  });

  it.each([
    ["finished", "confirmed", {}],
    ["missed", "missed", {}],
    ["early", "upcoming", { scheduledTime: "13:30", confirmable: true }],
  ])("a task that is %s does not", (_, state, more) => {
    expect(nowPage(withTask(state, more)).now.kind).toBe("leaving");
  });

  it("ignores a due task that may be done at any time of day", () => {
    const anytime = [{ state: "due", scheduledTime: "anytime" } as const];
    expect(leavingEvent([MALL], anytime, NY, at("13:00"))).toBe(MALL);
  });

  it("draws an outing with numbered steps and without a start time or address", () => {
    const day = dayState("13:00", { eventsToday: [{ ...MALL, place: "5100 Kings Plaza" }] });
    expect(nowPage(day).now).toEqual({
      kind: "leaving",
      tab: "Leave at 1:15",
      title: "Meet Linda at Kings Plaza",
      clock: null,
      driver: null,
      directions: [
        "1. Walk to Flatbush Avenue.",
        "2. Take the B41 bus. The sign says Kings Plaza.",
        "3. Get off at the last stop.",
      ],
      place: null,
    });
  });

  it("draws a visit with its time, the driver and the address", () => {
    const day = dayState("10:00", { eventsToday: [PATEL] });
    expect(nowPage(day).now).toEqual({
      kind: "leaving",
      tab: "Leave at 10:15",
      title: "Dr. Patel",
      clock: "at 11:00",
      driver: "Sarah is driving",
      directions: [],
      place: "45 Main Street, third floor",
    });
  });

  it("names what comes after the event on the card as Next up, never the event itself", () => {
    const lunch = fixtureTask("lunch", "12:30", "Lunch");
    const visit = dayState("10:00", { tasks: [lunch], eventsToday: [PATEL] });
    expect(nowPage(visit).next).toEqual({ title: "Lunch", tail: " at 12:30" });
    expect(visit.nextUp?.title).toBe("Dr. Patel");
    expect(nowPage(dayState("10:00", { eventsToday: [PATEL] })).next).toBeNull();
  });
});

describe("drawing the leaving card", () => {
  function nextRuleDrawn(state: DeviceState, screen: Screen): boolean {
    const { inner, nextTop } = nowCardGeometry(screen);
    const { levels } = renderFrame(state, screen, "now");
    const row = (Math.round(nextTop) + 1) * screen.width;
    return [2, inner.w / 2, inner.w - 2].every((x) => levels[row + Math.round(inner.x + x)] === 0);
  }

  it("leaves Next up out when the steps fill the card, and keeps it when it fits", () => {
    const pills = fixtureTask("pills", "18:00", "Evening pills");
    const day = (directions: string[]) =>
      dayState("13:00", {
        tasks: [pills],
        eventsToday: [{ ...MALL, directions }],
      });
    for (const screen of FRAME_SCREENS) {
      expect(nextRuleDrawn(day(MALL.directions!), screen)).toBe(false);
      expect(nextRuleDrawn(day(["Take the B12 bus."]), screen)).toBe(true);
      const visit = dayState("10:00", { tasks: [pills], eventsToday: [PATEL] });
      expect(nextRuleDrawn(visit, screen)).toBe(true);
    }
  });

  const endings = (event: DayEvent, change: (e: DayEvent) => DayEvent, screen: Screen): boolean => {
    const draw = (e: DayEvent) =>
      Buffer.from(renderFrame(dayState("13:00", { eventsToday: [e] }), screen, "now").levels);
    return !draw(event).equals(draw(change(event)));
  };
  const lastLetter = (text: string): string => `${text.slice(0, -1)}M`;

  it.each([
    ["ordinary words", longest],
    ["the widest letter", (length: number) => "W".repeat(length)],
  ])("draws the end of every step and of the driver at the limits, in %s", (_, fill) => {
    const event: DayEvent = {
      ...MALL,
      label: fill(200),
      driver: fill(MAX_DRIVER),
      directions: [fill(MAX_DIRECTION), fill(MAX_DIRECTION), fill(MAX_DIRECTION)],
    };
    for (const screen of FRAME_SCREENS) {
      expect(endings(event, (e) => ({ ...e, driver: lastLetter(e.driver!) }), screen)).toBe(true);
      for (const n of [0, 1, 2]) {
        const change = (e: DayEvent): DayEvent => ({
          ...e,
          directions: e.directions!.map((step, i) => (i === n ? lastLetter(step) : step)),
        });
        expect(endings(event, change, screen), `step ${n + 1} at ${screen.width}`).toBe(true);
      }
    }
  });

  it("keeps the start time of a visit with a very long name", () => {
    const visit = (startTime: string): DayEvent => ({ ...PATEL, label: longest(200), startTime });
    for (const screen of FRAME_SCREENS) {
      const draw = (e: DayEvent) =>
        Buffer.from(renderFrame(dayState("10:00", { eventsToday: [e] }), screen, "now").levels);
      expect(draw(visit("11:00")).equals(draw(visit("11:30")))).toBe(false);
    }
  });

  it("stays inside the card on every drawable screen", () => {
    const screens = [
      ...FRAME_SCREENS,
      { width: 478, height: 334, greys: 2 },
      { width: 680, height: 960, greys: 4 },
      { width: 1194, height: 834, greys: 4 },
    ];
    const long = { driver: longest(MAX_DRIVER), label: longest(200), place: longest(300) };
    const steps = [1, 2, 3].map(() => longest(MAX_DIRECTION));
    for (const screen of screens) {
      const { box, inner } = nowCardGeometry(screen);
      const bottom = Math.round(box.y + box.h);
      const border = Math.ceil((8 * box.w) / 600);
      for (const event of [
        { ...MALL, ...long, directions: steps },
        { ...MALL, ...long, directions: null },
      ]) {
        const { levels } = renderFrame(dayState("13:00", { eventsToday: [event] }), screen, "now");
        const blank = (x0: number, x1: number, y0: number, y1: number): boolean => {
          for (let y = Math.round(y0); y < Math.round(y1); y += 1) {
            for (let x = Math.round(x0); x < Math.round(x1); x += 1) {
              if (levels[y * screen.width + x] !== screen.greys - 1) return false;
            }
          }
          return true;
        };
        const where = `${screen.width}x${screen.height}`;
        expect(blank(inner.x, inner.x + inner.w, bottom - 2 * border, bottom - border), where).toBe(
          true,
        );
        expect(
          blank(inner.x + inner.w + 2, box.x + box.w - border, box.y + border, bottom - border),
          where,
        ).toBe(true);
        expect(blank(box.x + box.w + 2, box.x + box.w + 2 * border, box.y, bottom), where).toBe(
          true,
        );
      }
    }
  });
});

describe("limits", () => {
  it("accepts a leave time only before the start", () => {
    expect(requireLeaveAt("13:59", "14:00")).toBe("13:59");
    expect(requireLeaveAt(undefined, "14:00")).toBeUndefined();
    expect(() => requireLeaveAt("14:00", "14:00")).toThrow("before the event starts");
    expect(() => requireLeaveAt("1:15", "14:00")).toThrow("HH:MM");
  });

  it("trims directions and refuses a fourth or one that is too long", () => {
    expect(cleanDirections(["  Take the\n B12  bus. ", " "])).toEqual(["Take the B12 bus."]);
    expect(cleanDirections([])).toBeUndefined();
    expect(cleanDirections(["x".repeat(MAX_DIRECTION)])).toHaveLength(1);
    expect(() => cleanDirections(["a", "b", "c", "d"])).toThrow("3 directions at most");
    expect(() => cleanDirections(["a", "x".repeat(MAX_DIRECTION + 1)])).toThrow(
      "Direction 2 is too long for the display: 51 characters, 50 at most",
    );
  });
});
