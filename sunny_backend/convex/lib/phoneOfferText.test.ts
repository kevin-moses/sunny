import { describe, expect, it } from "vitest";
import { offerText } from "./phoneOfferText";
import type { OfferFacts, OnDisplay } from "./phoneOfferText";

const OLD = "718-555-0177";
const NEW = "718-555-0199";

function facts(fields: Partial<OfferFacts> = {}): OfferFacts {
  return {
    name: "Dr. Patel",
    isNewContact: false,
    phone: NEW,
    previousPhone: OLD,
    saysChanged: true,
    senderIsNew: false,
    onDisplay: "now_page",
    state: { kind: "pending" },
    ...fields,
  };
}

const approved = { kind: "approved", by: "Sarah", stillThere: true } as const;

describe("offerText", () => {
  it.each<[OnDisplay, string]>([
    ["now_page", `Changed to ${NEW} on the display. Sarah approved it.`],
    [
      "good_to_know_page",
      `Changed to ${NEW} on the display, on the Good to know page. Sarah approved it.`,
    ],
    ["no_room", `Changed to ${NEW}. The display has no room for it today. Sarah approved it.`],
    ["another_day", `Changed to ${NEW}. The display does not show it today. Sarah approved it.`],
    ["no_display", `Changed to ${NEW}. No display is connected. Sarah approved it.`],
  ])("says where an approved number shows: %s", (onDisplay, text) => {
    expect(offerText(facts({ onDisplay, state: approved })).split("\n")[1]).toBe(text);
  });

  it("does not claim that a missing display shows a number", () => {
    expect(offerText(facts({ onDisplay: "no_display" }))).toBe(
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
