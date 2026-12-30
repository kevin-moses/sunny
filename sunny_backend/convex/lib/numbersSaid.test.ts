import { describe, expect, it } from "vitest";
import { numbersSaid, phoneKeysIn, unknownNumber } from "./numbersSaid";
import type { UnknownNumber } from "./numbersSaid";

function unknown(text: string | string[], ...messages: string[]): UnknownNumber | null {
  const texts = typeof text === "string" ? [text] : text;
  return unknownNumber(texts, new Set(messages.flatMap(numbersSaid)));
}

describe("a number that a caregiver typed", () => {
  it.each([
    ["718-555-0142", "Sarah is at (718) 555-0142."],
    ["+1 718 555 0142", "7185550142"],
    ["718-555-0142 ext 4", "718-555-0142, extension 4"],
    ["718-555-0142 ext 12", "718-555-0142 #12"],
    ["Call 718-555-0142 9 to 5", "Call 718-555-0142, 9 to 5"],
    ["718-555-0142", "Her zip is 11215 718-555-0142"],
    ["718-555-0142 or 718-555-0143", "718-555-0142 718-555-0143"],
    ["+44 20 7946 0958", "call +44 (20) 7946-0958 10:00 to 5"],
    ["+44 20 7946 0958", "+44 20 7946 0958 718-555-0142"],
    ["555-0142", "just 555-0142"],
    ["555-0142", "Room 204 555-0142"],
    ["718-555-0142", "Dr. Patel 10:00 718-555-0142"],
    ["718-555-0142", "03/04 718-555-0142"],
    ["718-555-0142", "718-555-0142 24/7"],
    ["718-555-0142", "718-555-0142 9-5"],
    ["718-555-0142", "718-555-0142/0143"],
    ["718-555-0142", "area code 718, 555-0142"],
    ["718-555-0142", "+718-555-0142"],
    ["718-555-0142", "order number 7185550142"],
    ["718-555-0142", "\u2068718\u2011555\u20110142\u2069"],
    ["718-555-0142", "718-555-0142 ext 4"],
    ["718-555-0142, press 2", "718-555-0142, press 2 for appointments"],
    ["718-555-0142", "718-555-0142 option 2"],
    ["718-555-0142", "718-555-0142 #2"],
    ["718-555-0142 ext 13", "718-555-0142 (ext 12 or 13)"],
    ["1-800-356-9377", "1-800-FLOWERS"],
    ["1-800-GO-FEDEX", "1-800-463-3339"],
    ["Rx 2125550188", "Her prescription is Rx 2125550188"],
    ["212 555 01 88", "Rx 2125550188"],
    ["212-555-0188", "212 555 01 88"],
    ["212 555 01 88", "212 555 01 88 9 to 5"],
    ["212 555 01 88", "Room 12 212 555 01 88 9 to 5"],
    ["claim 8005550199", "800-555-0199"],
    ["212 555 01 88", "+1 212 555 01 88 9 to 5"],
  ])("lets the agent write %s after %s", (text, message) => {
    expect(unknown(text, message)).toBeNull();
  });

  it.each([
    ["718-555-0142", "718-555-0143"],
    ["718-555-0142", "Put her number up"],
    ["718-555-0142", "+44 718 555 0142"],
    ["718-555-0142", "011 44 718 555 01 42"],
    ["212 555 01 88", "212 555 01 99"],
    ["+7 185 550 142", "718 555 0142"],
    ["555-0142", "718-555-0142"],
    ["718-555-0142 718-555-0199", "718-555-0142"],
    ["718.555.0142", "718-555-01-43"],
  ])("does not let the agent write %s after %s", (text, message) => {
    expect(unknown(text, message)?.extension).toBeNull();
  });

  it.each([
    ["718-555-0142 ext 5", "718-555-0142 ext 4", "5"],
    ["718-555-0142 ext 4", "718-555-0142", "4"],
    ["718-555-0142 ext 2", "718-555-0142, press 2", "2"],
    ["718-555-0142 ext 2", "718-555-0142 #2", "2"],
  ])("names the extension of %s that %s does not have", (text, message, extension) => {
    expect(unknown(text, message)).toEqual({ number: "718-555-0142", extension });
  });
});

describe("text from the agent", () => {
  it.each([
    "Call two one two, five five five, zero one eight eight.",
    "Call two-one-two five-five-five oh-one-eight-eight",
    "Call one eight hundred, five five five, zero one eight eight",
    "Call 2, 1, 2, 5, 5, 5, 0, 1, 8, 8",
    "Call 212, 555, 0188",
    "Call 212:555:0188",
    "Call 212 then 555 then 0188",
    "Call 212 555-O188",
    "Call 2125550188",
    "Call (212)5550188",
    "Call 555-0188",
    "Call 555 0188",
    "Call 1-800-FLOWERS",
    "Call 1-800-go-fedex",
    "Call 1-800-555-CARE",
    "Call 800 FLOWERS",
    "Call \u2461\u2460\u2461-\u2464\u2464\u2464-\u24ea\u2460\u2467\u2467",
    "Call 2\ufe0f\u20e31\ufe0f\u20e32\ufe0f\u20e35\ufe0f\u20e35\ufe0f\u20e35\ufe0f\u20e30\ufe0f\u20e31\ufe0f\u20e38\ufe0f\u20e38\ufe0f\u20e3",
    "Call \u0662\u0661\u0662-\u0665\u0665\u0665-\u0660\u0661\u0668\u0668",
    "Call \uff12\uff11\uff12-555-0188",
    "Call 212\u200b-555-0188",
    "Call +44 20 7946 0958",
    "Call 011 44 20 7946 0958",
    "Room 4, 212-555-0188",
    "Order at 212-555-0188",
    "Order #4155550142",
    "Call 212 555 01 88",
    "Call 212-555-01-88",
    "Call 212555-0188",
    "Call 212 555 018 8",
    "Call 21 25 55 01 88",
    "Call me at 21255 50188",
    "Call 800 5550199",
    "Call 1 212 555 01 88",
    "Call +1 (212) 55-501-88",
    "Call claim 8005550199",
    "Order 8005550199 now",
    "Call case 2125550188",
    "Prescription no. 212 555 01 88",
    "Open 9-5 212-555-01-88",
    "On 10/12 212 555 01 88",
    "On 2026-11-12 212 555 01 88",
    "Room 4 212 555 01 88",
    "Call 212 555 01 88 ext 4",
  ])("has a phone number in %s", (text) => {
    expect(unknown(text)).not.toBeNull();
  });

  it.each([
    [["Bank 212-555", "0188 is the rest"]],
    [["Call 212-555", "then 0188"]],
    [["Bank 212", "555-0188"]],
    [["Bank 212 555 01", "88"]],
    [["Call 212 555 01 88", "12 Main Street"]],
    [["12 Main Street 4", "212 555 01 88"]],
  ])("has a phone number split over the fields %j", (texts) => {
    expect(unknown(texts)).not.toBeNull();
  });

  it.each([
    "Party on 2026-11-12 at 2:00",
    "Party on 11/12/2026 14.00",
    "Dec 30 - Jan 2, 12/30 - 1/2",
    "12/30/2026-1/2/2027",
    "School 2026-2027",
    "Passport 2026 - 2036",
    "550 First Ave, New York, NY 10016-1234",
    "NY 10016 - 1234",
    "Open 9-5, room 1204",
    "Mon-Fri 8:30 - 4:30",
    "Use the stairs",
    "One or two of the three keys",
    "Take the B12 bus to 4100 Main Street",
    "Bus 12 / 14 / 16",
    "Apt 345 1530 Broadway",
    "45-15 12-34 Queens Blvd 11372",
    "Take 1-2 tablets (500 mg)",
    "Take 500-1000 mg",
    "Take 250, 500, 1000 mg",
    "Drink 200-1500 ml",
    "Blood pressure 120/80 - 130/85",
    "Rx 1234567",
    "Prescription number 555-1234",
    "Order 114-1234567-1234567",
    "Order 5555-1234",
    "Order number 114-1234567-1234567",
    "Account 41-1234-5678-0001-2",
    "Steps 1 2 3 4 5 6 7 8 9 10",
    "Steps 2 3 4 5 6 7 8 9 10",
    "0800 1400 2000",
    "800 members came",
    "Seven o'clock",
    "Open 9:00, 13:00 and 18:30",
    "Away 2026-11-12-13",
    "Away 2026-11-12 - 2026-11-14",
    "Away 3-14 - 3-16 2026",
    "Away 8-10-26-8-12-26",
    "Away Nov 12 - Nov 14 2026",
    "Bus 22 34 56 78 90",
    "Take bus 212 at stop 404988",
    "New York, NY 10016-1234 2",
    "Take 250 500 1000 mg",
    "Paid $2125550188",
    "Rx 212555018",
    "Case 1125550188",
    "Case 2120550188",
  ])("has no phone number in %s", (text) => {
    expect(unknown(text)).toBeNull();
  });

  it("stays quick on 4,000 hostile characters", () => {
    const pieces = [
      ...[" ", "-", "1", "1 ", "+", "+1", "(", ",", "\u2460", "\u0661", "o", "oh ", "one ", "one-"],
      ...[
        "718-555-0142 ",
        "718-555-",
        "ext ",
        "1-800-",
        "A-",
        "order ",
        "then ",
        "718 then ",
        "00 ",
        "212 555 01 88 ",
        "2125550188 ",
        "212-",
        "2 (",
        "2 - ",
        "1 2 3 4 5 6 7 8 9 10 ",
        "2026-11-12-",
        "3-14 - 3-16 ",
        "room 21 ",
        "NY 10016-",
      ],
    ];
    for (const piece of pieces) {
      const text = piece.repeat(4_000).slice(0, 4_000);
      const start = performance.now();
      numbersSaid(text);
      phoneKeysIn([text]);
      expect(performance.now() - start, piece).toBeLessThan(300);
    }
  });
});
