import { describe, expect, it } from "vitest";
import type { DeviceState } from "./deviceState";
import { DEFAULT_SCREEN, buildFrameModel, frameEtag, renderFrame, drawnNowPage } from "./frame";
import type { Frame, Screen } from "./frame";
import { wallPlaces } from "./shownWall";
import {
  LONGEST_WALL,
  USUAL_WALL,
  caseState,
  expectSameFrame,
  fixtureNote,
  fixtureNumber,
  inSlot,
} from "./frameFixtures.helpers";
import type { Wall } from "./wall";

describe("notes and phone numbers", () => {
  const withWall = (wall: Wall): DeviceState => ({ ...caseState("due"), wall });
  const SCREENS = [DEFAULT_SCREEN, { width: 1194, height: 834, greys: 4 }];

  function region(state: DeviceState, page: "now" | "know", screen: Screen, box: number[]) {
    const { levels } = renderFrame(state, screen, page);
    const scale = Math.min(screen.width / 1194, screen.height / 834);
    const [x0, y0, x1, y1] = box.map((v) => Math.round(v * scale)) as [
      number,
      number,
      number,
      number,
    ];
    const rows: number[][] = [];
    for (let y = y0; y < y1; y += 1) {
      rows.push([...levels.subarray(y * screen.width + x0, y * screen.width + x1)]);
    }
    return rows;
  }

  const inked = (rows: number[][], paper: number): boolean =>
    rows.some((row) => row.some((level) => level !== paper));

  it("gives Now at most three notes, with their full wording", () => {
    const state = withWall(USUAL_WALL);
    expect(buildFrameModel(state, "now")).toMatchObject({
      notes: [
        { full: "The elevator is broken. Use the stairs until Friday." },
        { full: "A package comes today." },
        { full: "The trash goes out tonight. Use the blue bin." },
      ],
    });
    const know = buildFrameModel(state, "know");
    expect(know.page === "know" && know.notes.map((n) => n.full)).toEqual([
      "The elevator is broken. Use the stairs until Friday.",
      "A package comes today.",
      "The trash goes out tonight. Use the blue bin.",
      "Linda's birthday is Friday.",
    ]);
  });

  it("draws a note's details on Now, above the phone numbers", () => {
    const directions = fixtureNote(
      "d",
      "Directions to the library",
      "Take the 5 bus to Main Street",
    );
    const wall = { ...USUAL_WALL, notes: [directions], moreNumbers: [] };
    expect(drawnNowPage(withWall(wall), DEFAULT_SCREEN).notes).toEqual([
      "Directions to the library. Take the 5 bus to Main Street.",
    ]);
    const titleOnly = { ...wall, notes: [{ ...directions, full: directions.line }] };
    const block = [680, 206, 1194, 456];
    expect(region(withWall(wall), "now", DEFAULT_SCREEN, block)).not.toEqual(
      region(withWall(titleOnly), "now", DEFAULT_SCREEN, block),
    );
  });

  it("keeps the title of a note on Now when its details do not fit beside the others", () => {
    const [first, second] = [
      fixtureNote("a", "The elevator is broken", "Use the stairs until Friday"),
      fixtureNote(
        "b",
        "Directions to the library",
        "Take the 5 bus to Main Street, then walk two blocks west",
      ),
    ];
    const wall = { ...USUAL_WALL, notes: [first, second], moreNumbers: [] };
    expect(drawnNowPage(withWall(wall), DEFAULT_SCREEN).notes).toEqual([first.full, second.line]);
    const places = wallPlaces(wall, [], ["now", "today", "know"], DEFAULT_SCREEN);
    expect([places.get("a"), places.get("b")]).toEqual(["now_page", "good_to_know_page"]);
    expect(wallPlaces(wall, [], ["now", "today"], DEFAULT_SCREEN).get("b")).toBe("page_not_drawn");
  });

  it("says a note has no room when only its title is drawn", () => {
    const long = (id: string, sentences: number) =>
      fixtureNote(id, `Note ${id}`, "Water the garden. ".repeat(sentences));
    const wall = { ...USUAL_WALL, notes: [long("a", 17), long("b", 28)], moreNumbers: [] };
    expect(drawnNowPage(withWall(wall), DEFAULT_SCREEN).notes).toEqual(["Note a.", "Note b."]);
    const places = wallPlaces(wall, [], ["now", "today", "know"], DEFAULT_SCREEN);
    expect([places.get("a"), places.get("b")]).toEqual(["good_to_know_page", "no_room"]);
  });

  it("draws the two numbers at the same place on Now and on the know page", () => {
    const block = [680, 456, 1194, 730];
    for (const wall of [USUAL_WALL, LONGEST_WALL]) {
      for (const screen of SCREENS) {
        const now = region(withWall(wall), "now", screen, block);
        expect(inked(now, screen.greys - 1)).toBe(true);
        expect(region(withWall(wall), "know", screen, block)).toEqual(now);
      }
    }
  });

  it("keeps the numbers in place without notes, and a number in its slot without the other", () => {
    const block = [680, 456, 1194, 730];
    const second = [680, 620, 1194, 730];
    const all = withWall(USUAL_WALL);
    const alone = withWall({ notes: [], numbers: [USUAL_WALL.numbers[1]!], moreNumbers: [] });
    const noNotes = withWall({ ...USUAL_WALL, notes: [] });
    expect(region(noNotes, "now", DEFAULT_SCREEN, block)).toEqual(
      region(all, "now", DEFAULT_SCREEN, block),
    );
    expect(region(alone, "now", DEFAULT_SCREEN, second)).toEqual(
      region(all, "now", DEFAULT_SCREEN, second),
    );
    expect(inked(region(alone, "now", DEFAULT_SCREEN, [680, 520, 1194, 615]), 3)).toBe(false);
  });

  it("draws no heading over an empty block", () => {
    const column = [676, 206, 1194, 730];
    expect(inked(region(caseState("due"), "now", DEFAULT_SCREEN, column), 3)).toBe(false);
    const numbersOnly = withWall({ ...USUAL_WALL, notes: [], moreNumbers: [] });
    expect(inked(region(numbersOnly, "now", DEFAULT_SCREEN, [676, 206, 1194, 456]), 3)).toBe(false);
    expect(inked(region(numbersOnly, "know", DEFAULT_SCREEN, [0, 206, 1194, 456]), 3)).toBe(false);
  });

  it("keeps the longest allowed text in its column, with paper between the blocks", () => {
    for (const screen of SCREENS) {
      const paper = screen.greys - 1;
      const state = withWall(LONGEST_WALL);
      for (const page of ["now", "know"] as const) {
        const blank = (box: number[]): boolean => !inked(region(state, page, screen, box), paper);
        const where = `${page} at ${screen.width}`;
        expect(blank([652, 206, 678, 730]), `${where}: gutter`).toBe(true);
        expect(blank([1149, 206, 1194, 730]), `${where}: right margin`).toBe(true);
        expect(blank([680, 452, 1146, 474]), `${where}: above Phone numbers`).toBe(true);
        expect(blank([680, 716, 1146, 732]), `${where}: above the strip`).toBe(true);
      }
    }
  });

  it("draws only whole notes on the know page, in rank order, and skips one with no room", () => {
    const note = (id: string, sentences: number) =>
      fixtureNote(id, `Note ${id}`, Array(sentences).fill("Water the garden").join(". "));
    const draw = (notes: Wall["notes"]): Frame =>
      renderFrame(withWall({ notes, numbers: [], moreNumbers: [] }), DEFAULT_SCREEN, "know");
    const [first, tooLong, last] = [note("a", 12), note("b", 12), note("c", 1)];
    expectSameFrame(draw([first!, tooLong!, last!]), draw([first!, last!]));
    const endless = note("d", 40);
    expectSameFrame(draw([endless]), draw([{ ...endless, full: endless.line }]));
  });

  it("never cuts a digit: a wide number is drawn smaller", () => {
    const wide = (phone: string): DeviceState =>
      withWall({
        notes: [],
        numbers: [inSlot(1, fixtureNumber("Sarah", phone))],
        moreNumbers: [],
      });
    const block = [680, 456, 1194, 620];
    const ends = ["1", "7"].map((digit) =>
      region(wide(`+1 (718) 555-0142 ext. 12345678${digit}`), "now", DEFAULT_SCREEN, block),
    );
    expect(ends[0]).not.toEqual(ends[1]);
  });

  it("gives Now a new ETag only for the notes and numbers it draws", () => {
    const tag = (wall: Wall): string =>
      frameEtag(buildFrameModel(withWall(wall), "now"), DEFAULT_SCREEN, "packed");
    const base = tag(USUAL_WALL);
    expect(tag({ ...USUAL_WALL, moreNumbers: [], notes: USUAL_WALL.notes.slice(0, 3) })).toBe(base);
    expect(tag({ ...USUAL_WALL, notes: USUAL_WALL.notes.slice(1) })).not.toBe(base);
    expect(tag({ ...USUAL_WALL, numbers: USUAL_WALL.numbers.slice(1) })).not.toBe(base);
  });
});
