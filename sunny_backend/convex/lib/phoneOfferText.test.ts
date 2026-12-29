import { describe, expect, it } from "vitest";
import { offerText } from "./phoneOfferText";
import type { OfferFacts, OfferPlace } from "./phoneOfferText";
import type { DisplayReport } from "./displayFetches";

const OLD = "718-555-0177";
const NEW = "718-555-0199";

const UP_TO_DATE: DisplayReport = { kind: "up_to_date", lastCheckedAt: 1 };
const PENDING: DisplayReport = { kind: "change_pending", lastCheckedAt: 1 };
const MISSED: DisplayReport = { kind: "offline", lastCheckedAt: 1, hasLatest: false };
const CUT_OFF: DisplayReport = { kind: "offline", lastCheckedAt: 1, hasLatest: true };
const UNUSED: DisplayReport = { kind: "never_fetched", lastCheckedAt: 1 };

function facts(fields: Partial<OfferFacts> = {}): OfferFacts {
  return {
    name: "Dr. Patel",
    isNewContact: false,
    phone: NEW,
    previousPhone: OLD,
    saysChanged: true,
    senderIsNew: false,
    display: UP_TO_DATE,
    place: "now_page",
    state: { kind: "pending" },
    ...fields,
  };
}

const approved = {
  kind: "approved",
  by: "Sarah",
  stillThere: true,
  pickedUp: true,
  replacedOnWall: true,
} as const;

describe("offerText", () => {
  const outcomeOf = (fields: Partial<OfferFacts>): string =>
    offerText(facts({ state: approved, ...fields })).split("\n")[1]!;

  it.each<[OfferPlace, string]>([
    ["now_page", `Changed to ${NEW} on the display. Sarah approved it.`],
    [
      "good_to_know_page",
      `Changed to ${NEW} on the display, on the Good to know page. Sarah approved it.`,
    ],
    [
      "page_not_drawn",
      `Changed to ${NEW}. The display cannot show the page it is on yet. Sarah approved it.`,
    ],
    ["no_room", `Changed to ${NEW}. The display has no room for it today. Sarah approved it.`],
    [
      "cannot_draw",
      `Changed to ${NEW}. The display cannot draw this contact's name. Sarah approved it.`,
    ],
    ["another_day", `Changed to ${NEW}. The display does not show it today. Sarah approved it.`],
  ])("says where an approved number shows: %s", (place, text) => {
    expect(outcomeOf({ place })).toBe(text);
  });

  it.each<[string, DisplayReport, string]>([
    ["none", { kind: "none" }, "No display is connected."],
    ["never fetched", UNUSED, "The display has not shown any phone numbers yet."],
    ["change pending", PENDING, "The display has not picked it up yet."],
    ["offline", MISSED, `The display is offline and may still show ${OLD}.`],
  ])("does not claim that the display shows an approved number: %s", (_, display, text) => {
    const state = { ...approved, pickedUp: false };
    expect(outcomeOf({ display, state })).toBe(`Changed to ${NEW}. ${text} Sarah approved it.`);
  });

  it("claims no old number on an offline display that never had one", () => {
    const state = { ...approved, pickedUp: false, replacedOnWall: false };
    expect(outcomeOf({ display: MISSED, previousPhone: null, state })).toBe(
      `Added ${NEW}. The display is offline and does not show it yet. Sarah approved it.`,
    );
    expect(outcomeOf({ display: CUT_OFF })).toBe(
      `Changed to ${NEW} on the display. Sarah approved it.`,
    );
  });

  it("keeps saying that a number is on the display while a later change is on its way", () => {
    expect(outcomeOf({ display: PENDING })).toBe(
      `Changed to ${NEW} on the display. Sarah approved it.`,
    );
  });

  it.each([PENDING, MISSED, UNUSED])(
    "does not say what a display shows while unsure: %j",
    (display) => {
      const text = offerText(facts({ display }));
      expect(text).toContain(`The number Sunny has now is ${OLD}.`);
      expect(text).not.toContain("The display shows");
    },
  );

  it("does not claim that a missing display shows a number", () => {
    expect(offerText(facts({ display: { kind: "none" } }))).toBe(
      [
        `An email says Dr. Patel has a new number, ${NEW}. The number Sunny has now is ${OLD}.`,
        "No display is connected. One connected later can show it.",
        "Not sure? Call the number you have now and ask.",
      ].join("\n"),
    );
  });

  it("names a caregiver who has left as a caregiver", () => {
    expect(offerText(facts({ state: { kind: "kept", by: null } }))).toContain(
      `A caregiver kept ${OLD}.`,
    );
  });

  it("words a contact without an earlier number", () => {
    const first = { previousPhone: null, saysChanged: false };
    expect(offerText(facts({ ...first, state: { kind: "kept", by: "Sarah" } }))).toContain(
      "Sarah chose not to use it.",
    );
    expect(offerText(facts({ ...first, state: { kind: "undone", by: "Sarah" } }))).toContain(
      `${NEW} was removed again. Sarah undid it.`,
    );
  });
});
