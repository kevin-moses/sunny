import { describe, expect, it } from "vitest";
import {
  LONGEST_WALL,
  dayState,
  fixtureNote,
  fixtureNumber,
  inSlot,
} from "./frameFixtures.helpers";
import { DEFAULT_SCREEN, buildFrameModel, renderFrame } from "./frame";
import { drawableText } from "./frameText";
import { nowPageOf } from "./nowPage";
import { wallPlaces } from "./shownWall";
import { CAROUSEL_PAGES } from "./validators";
import type { Wall } from "./wall";

function wallOf(notes: Wall["notes"], numbers = 0): Wall {
  const all = Array.from({ length: numbers }, (_, i) => fixtureNumber(`N${i}`, `718-555-010${i}`));
  return {
    notes,
    numbers: all.slice(0, 2).map((number, i) => inSlot(i === 0 ? 1 : 2, number)),
    moreNumbers: all.slice(2),
  };
}

function short(count: number): Wall["notes"] {
  return Array.from({ length: count }, (_, i) => fixtureNote(`n${i}`, `Note ${i}`));
}

describe("wallPlaces", () => {
  it("says which page holds each item, and which items have no room", () => {
    const places = wallPlaces(wallOf(short(4), 5), ["x"], CAROUSEL_PAGES, DEFAULT_SCREEN);
    expect(Object.fromEntries(places)).toEqual({
      x: "cannot_draw",
      n0: "now_page",
      n1: "now_page",
      n2: "now_page",
      n3: "good_to_know_page",
      N0: "now_page",
      N1: "now_page",
      N2: "good_to_know_page",
      N3: "good_to_know_page",
      N4: "no_room",
    });
  });

  it("does not count a page that the display does not draw", () => {
    const wall = wallOf(short(4), 5);
    const on = (pages: Parameters<typeof wallPlaces>[2]) => {
      const places = wallPlaces(wall, [], pages, DEFAULT_SCREEN);
      return ["n0", "n3", "N0", "N2", "N4"].map((id) => places.get(id));
    };
    expect(on(["now", "today"])).toEqual([
      "now_page",
      "page_not_drawn",
      "now_page",
      "page_not_drawn",
      "no_room",
    ]);
    expect(on(["know"])).toEqual([
      "good_to_know_page",
      "good_to_know_page",
      "good_to_know_page",
      "good_to_know_page",
      "no_room",
    ]);
  });

  it("gives a page to exactly the notes whose removal changes the drawn page", () => {
    for (const notes of [short(12), LONGEST_WALL.notes]) {
      const places = wallPlaces(wallOf(notes), [], CAROUSEL_PAGES, DEFAULT_SCREEN);
      const draw = (shown: Wall["notes"]) =>
        Buffer.from(
          renderFrame(dayState("09:00", { wall: wallOf(shown) }), DEFAULT_SCREEN, "know").levels,
        );
      const all = draw(notes);
      const drawn = notes.filter((note) => places.get(note.id) !== "no_room");
      expect(drawn.length).toBeLessThan(notes.length);
      expect(draw(drawn).equals(all)).toBe(true);
      for (const note of notes.slice(3)) {
        const same = draw(notes.filter((other) => other !== note)).equals(all);
        expect(same, note.id).toBe(places.get(note.id) === "no_room");
      }
    }
  });
});

describe("drawableText", () => {
  it("keeps text whose letters and digits are all drawn, without its symbols", () => {
    expect(drawableText("Caf\u00e9 at 3 \u{1F389}")).toBe("Caf\u00e9 at 3");
    expect(drawableText("Take \u00bd")).toBe("Take 1/2");
  });

  it("refuses text that loses a letter or a digit, or has none", () => {
    for (const text of [
      "\u041b\u0438\u0444\u0442",
      "Call \u041e\u043b\u044f at 3",
      "Room \u0663",
      "\u{1F48A}",
      "...",
      "",
    ]) {
      expect(drawableText(text), text).toBeNull();
    }
  });
});

describe("nowPageOf", () => {
  it("has the words that the Now page draws", () => {
    const label = "Dr. \u041f\u0430\u0442\u0435\u043b\u044c";
    const leaving = {
      eventId: "e",
      localDate: "2026-11-07",
      label,
      time: "2:00",
      leaveAt: "1:15",
      driver: "Sarah \u{1F697}",
      place: "\u0421\u0430\u0434",
      directions: [],
    } as unknown as NonNullable<ReturnType<typeof dayState>["leaving"]>;
    const state = { ...dayState("09:00", {}), leaving };
    const { card } = nowPageOf(state);
    expect(card).toMatchObject({ kind: "leaving", label: "Dr.", driver: "Sarah", place: null });
    expect(buildFrameModel(state, "now")).toMatchObject({
      now: { title: "Dr.", driver: "Sarah is driving", place: null },
    });
  });
});
