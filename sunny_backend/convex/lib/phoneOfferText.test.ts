import { describe, expect, it } from "vitest";
import { offerText } from "./phoneOfferText";
import type { OfferFacts, OfferPlace } from "./phoneOfferText";
import type { DisplayReport, NumberProof } from "./displayFetches";

const OLD = "718-555-0177";
const NEW = "718-555-0199";

const UP_TO_DATE: DisplayReport = { kind: "up_to_date", lastCheckedAt: 1 };
const PENDING: DisplayReport = { kind: "change_pending", lastCheckedAt: 1 };
const MISSED: DisplayReport = { kind: "offline", lastCheckedAt: 1, hasLatest: false };
const CUT_OFF: DisplayReport = { kind: "offline", lastCheckedAt: 1, hasLatest: true };
const UNUSED: DisplayReport = { kind: "never_fetched", lastCheckedAt: 1 };

const NEVER: NumberProof = { had: false, mayHaveHad: false };
const MAYBE: NumberProof = { had: false, mayHaveHad: true };
const HAD: NumberProof = { had: true, mayHaveHad: true };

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
    newNumber: NEVER,
    oldNumber: HAD,
    state: { kind: "pending" },
    ...fields,
  };
}

const approved = {
  kind: "approved",
  by: "Sarah",
  stillThere: true,
} as const;

describe("offerText", () => {
  const outcomeOf = (fields: Partial<OfferFacts>): string =>
    offerText(facts({ state: approved, newNumber: HAD, oldNumber: NEVER, ...fields })).split(
      "\n",
    )[1]!;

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
    [
      "offline",
      MISSED,
      `The display is offline. It may still have had ${OLD} when it last checked.`,
    ],
  ])("does not claim that the display shows an approved number: %s", (_, display, text) => {
    expect(outcomeOf({ display, newNumber: NEVER, oldNumber: MAYBE })).toBe(
      `Changed to ${NEW}. ${text} Sarah approved it.`,
    );
  });

  it("claims no old number on an offline display that never had one", () => {
    expect(outcomeOf({ display: MISSED, previousPhone: null, newNumber: NEVER })).toBe(
      `Added ${NEW}. The display is offline. It has not picked the number up yet. Sarah approved it.`,
    );
    expect(outcomeOf({ display: CUT_OFF })).toBe(
      `Changed to ${NEW}. The display is offline. It had the number when it last checked. Sarah approved it.`,
    );
  });

  it("says what the display had while a later change is on its way", () => {
    expect(outcomeOf({ display: PENDING })).toBe(
      `Changed to ${NEW}. The display had it when it last checked. Sarah approved it.`,
    );
  });

  it.each([PENDING, MISSED, CUT_OFF, UNUSED])(
    "does not say what a display shows while unsure: %j",
    (display) => {
      const text = offerText(facts({ display }));
      expect(text).toContain(`The number Sunny has now is ${OLD}.`);
      expect(text).not.toContain("The display shows");
    },
  );

  it("says what an offline display had, and only when it had the number", () => {
    const had = "The display is offline. It had this number when it last checked.";
    expect(offerText(facts({ display: CUT_OFF }))).toContain(had);
    expect(offerText(facts({ display: MISSED, place: "another_day" }))).toContain(had);
    expect(offerText(facts({ display: CUT_OFF, oldNumber: NEVER }))).not.toContain(had);
    expect(offerText(facts({ display: MISSED, oldNumber: MAYBE }))).not.toContain(had);
  });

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
