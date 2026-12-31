import { describe, expect, it } from "vitest";
import { comingUp } from "./comingUp";
import type { AheadEvent } from "./comingUp";
import type { DeviceState } from "./deviceState";
import { DEFAULT_SCREEN, buildFrameModel, renderFrame } from "./frame";
import type { FrameModel } from "./frame";
import { USUAL_WALL, dayState, fixtureEvent, longest } from "./frameFixtures.helpers";

const TODAY = "2026-12-30";

function ahead(label: string, localDate: string, startTime: string, place: string | null = null) {
  return {
    label,
    localDate,
    startTime,
    place,
  } satisfies AheadEvent;
}

function listed(state: DeviceState): Extract<FrameModel, { page: "now" }>["comingUp"] {
  const model = buildFrameModel(state, "now");
  if (model.page !== "now") throw new Error("Expected the Now page");
  return model.comingUp;
}

describe("comingUp", () => {
  it("lists the days after today, with the date, time and place", () => {
    const events = [
      ahead("Lunch", TODAY, "12:00"),
      ahead("Eye exam", "2027-01-12", "14:10", "20 Main Street"),
      ahead("Hearing test", "2027-01-12", "15:20", "20 Main Street"),
      ahead("Dentist", "2027-01-20", "11:30"),
    ];
    const visits = { day: "Tuesday, January 12", place: "20 Main Street" };
    expect(comingUp(events, TODAY)).toEqual([
      { ...visits, time: "2:10", label: "Eye exam" },
      { ...visits, time: "3:20", label: "Hearing test" },
      { day: "Wednesday, January 20", time: "11:30", label: "Dentist", place: null },
    ]);
  });

  it("lists a daily entry once, so it does not push out an appointment", () => {
    const events = [
      ...Array.from({ length: 14 }, (_, i) =>
        ahead("Class", `2027-01-${String(i + 1).padStart(2, "0")}`, "10:00"),
      ),
      ahead("Eye exam", "2027-01-12", "14:10"),
    ];
    expect(comingUp(events, TODAY).map(({ day }) => day)).toEqual([
      "Friday, January 1",
      "Tuesday, January 12",
    ]);
  });
});

describe("the Now page's empty column", () => {
  const upcoming = [fixtureEvent("exam", "14:10", "Eye exam", null, "2026-11-20")];

  it("lists what is coming up only while there are no notes and no numbers", () => {
    expect(listed(dayState("09:00", { upcoming }))).toHaveLength(1);
    const { notes, numbers } = USUAL_WALL;
    const none = { notes: [], numbers: [], moreNumbers: [] };
    expect(listed(dayState("09:00", { upcoming, wall: { ...none, notes } }))).toEqual([]);
    expect(listed(dayState("09:00", { upcoming, wall: { ...none, numbers } }))).toEqual([]);
  });

  it("stays above the strip however long the list is", () => {
    const crowded = Array.from({ length: 8 }, (_, i) => ({
      ...fixtureEvent(`visit-${i}`, "14:10", longest(120), null, `2026-11-${10 + i}`),
      place: longest(200),
    }));
    const { width, levels } = renderFrame(
      dayState("09:00", { ahead: crowded }),
      DEFAULT_SCREEN,
      "now",
    );
    const plain = renderFrame(dayState("09:00", {}), DEFAULT_SCREEN, "now").levels;
    const changed = levels.findLastIndex((level, i) => level !== plain[i]);
    expect(Math.floor(changed / width)).toBeGreaterThan(300);
    expect(Math.floor(changed / width)).toBeLessThan(580);
  });
});
