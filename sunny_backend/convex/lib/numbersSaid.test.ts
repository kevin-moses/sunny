import { describe, expect, it } from "vitest";
import { numbersSaid, unknownPhone } from "./numbersSaid";

function unknown(text: string, ...messages: string[]): string | null {
  return unknownPhone(text, new Set(messages.flatMap(numbersSaid)));
}

describe("unknownPhone", () => {
  it.each([
    ["718-555-0142", "Sarah is at (718) 555-0142."],
    ["+1 718 555 0142", "7185550142"],
    ["718-555-0142 ext 4", "718-555-0142, extension 4"],
    ["Call 718-555-0142 9 to 5", "Call 718-555-0142, 9 to 5"],
    ["718-555-0142", "Her zip is 11215 718-555-0142"],
    ["718-555-0142 or 718-555-0143", "718-555-0142 718-555-0143"],
    ["+44 20 7946 0958", "call +44 (20) 7946-0958"],
    ["555-0142", "just 555-0142"],
  ])("knows %s from %s", (text, message) => {
    expect(unknown(text, message)).toBeNull();
  });

  it.each([
    ["718-555-0142", "718-555-0143"],
    ["718-555-0142", "Put her number up"],
    ["718-555-0142", "+44 718 555 0142"],
    ["718-555-0142", "718-555-0142 ext 4"],
    ["718-555-0142 ext 5", "718-555-0142 ext 4"],
    ["718-555-0142 ext 4", "718-555-0142"],
    ["+7 185 550 142", "718 555 0142"],
    ["555-0142", "718-555-0142"],
    ["718-555-0142 718-555-0199", "718-555-0142"],
    ["718.555.0142", "718-555-01-43"],
  ])("does not know %s from %s", (text, message) => {
    expect(unknown(text, message)).not.toBeNull();
  });

  it("leaves dates, times, short numbers and plain words alone", () => {
    for (const text of [
      "Party on 2026-11-12 at 2:00",
      "Party on 11/12/2026",
      "Open 9-5, room 1204",
      "Use the stairs",
      "Take the B12 bus to 4100 Main Street",
    ]) {
      expect(unknown(text), text).toBeNull();
    }
  });
});
