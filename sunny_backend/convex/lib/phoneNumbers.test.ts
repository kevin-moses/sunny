import { describe, expect, it } from "vitest";
import { MAX_CANDIDATES, ownWords, phoneCandidates } from "./phoneNumbers";
import { phoneKey } from "./phoneRuns";
import { cleanPhone } from "./wall";

describe("phoneCandidates", () => {
  it.each([
    "718-555-0199",
    "(718) 555-0199",
    "(718)555-0199",
    "718.555.0199",
    "718 555 0199",
    "+1 718-555-0199",
    "1-718-555-0199",
    "+1 (718) 555-0199",
  ])("copies %s exactly, in a form the display accepts", (phone) => {
    expect(phoneCandidates(`Please call us at ${phone}.`)).toEqual([phone]);
    expect(cleanPhone(phone)).toBe(phone);
  });

  it.each([
    "718-555-0199 extension 4",
    "718-555-0199 ext 4",
    "718-555-0199 ext. 4",
    "718-555-0199, ext. 4",
    "718-555-0199 (ext 4)",
    "718-555-0199 ext: 4",
    "718-555-0199 ext.4",
    "718-555-0199 Extn 4",
    "718-555-0199 x4",
    "718-555-0199x4",
    "718-555-0199 - ext 4",
    "718-555-0199\nExt. 4",
  ])("keeps the extension of %s", (phone) => {
    expect(phoneCandidates(`Please call us at ${phone}.`)).toEqual(["718-555-0199 ext 4"]);
    expect(phoneCandidates(`Please call us at ${phone}, thank you`)).toHaveLength(1);
  });

  it("keeps an extension of six digits in a form the display accepts", () => {
    const [phone] = phoneCandidates("+1 (718) 555-0199 ext 123456");
    expect(phone).toBe("+1 (718) 555-0199 ext 123456");
    expect(cleanPhone(phone)).toBe(phone);
  });

  it.each([
    "718-555-0199 x1234567",
    "718-555-0199 ext 1234567",
    "718-555-0199 ext. four",
    "718-555-0199 extension",
    "718-555-0199 and ask for ext 4",
    "718-555-0199 ext 4 or 5",
    "718-555-0199 ext 4-5",
    "718-555-0199 ext \u0664",
    "718-555-0199 option 2",
    "718-555-0199, then press 2",
    "718-555-0199,,4",
    "718-555-0199 #",
    "718-555-0199 #4",
    "718-555-0199, #2 for refills",
  ])("offers nothing when it cannot read the extension of %s", (phone) => {
    expect(phoneCandidates(`Call ${phone} today`)).toEqual([]);
  });

  it("does not take the next line or an ordinary word for an extension", () => {
    for (const after of [
      "\n#4 Main Street",
      "\nX-ray desk",
      " x-ray desk",
      " extra hours",
      "\n4 Elm St",
    ]) {
      expect(phoneCandidates(`Call 718-555-0199${after}`), after).toEqual(["718-555-0199"]);
    }
  });

  it.each([
    "NY 10016 718-555-0199",
    "Suite 120 718-555-0199",
    "Suite 1200\n718-555-0199",
    "Tuesday 01/05/2027 718-555-0199",
    "January 1 718-555-0199",
    "2:00 718-555-0199",
    "718-555-0199 24/7",
    "718-555-0199 9-5",
    "718-555-0199, 5 days a week",
    "718-555-0199 9am-5pm",
  ])("is not put off by what stands next to the number in %s", (text) => {
    expect(phoneCandidates(text)).toEqual(["718-555-0199"]);
  });

  it("stays quick on 20,000 hostile characters", () => {
    const pieces = [
      ...[
        " ",
        "-",
        "1",
        "1 ",
        "+",
        "(",
        "718-555-0199 ",
        "718-555-0199\n",
        "718-555-",
        "x",
        "ext ",
      ],
      ...[
        "\n",
        "+1\n",
        "+1 ",
        "00 ",
        "A-",
        "1-800-",
        "order ",
        "then ",
        "1/1/",
        "718 then ",
        ",",
        "8",
      ],
    ];
    for (const piece of pieces) {
      const start = performance.now();
      phoneCandidates(piece.repeat(20_000).slice(0, 20_000));
      expect(performance.now() - start, piece).toBeLessThan(300);
    }
  });

  it("finds a number under a zip code or after a label", () => {
    expect(phoneCandidates("Brooklyn, NY 11215\n718-555-0199")).toEqual(["718-555-0199"]);
    expect(phoneCandidates("+1 718-555-0199\n+1 718-555-0198")).toEqual([
      "+1 718-555-0199",
      "+1 718-555-0198",
    ]);
    expect(phoneCandidates("(718-555-0199)")).toEqual(["718-555-0199"]);
    expect(phoneCandidates("Tel:718-555-0199, Fax:718-555-0198")).toEqual([
      "718-555-0199",
      "718-555-0198",
    ]);
  });

  it.each([
    ["premium", "900-555-0199"],
    ["a premium exchange", "718-976-0199"],
    ["personal", "500-555-0199"],
    ["a Caribbean number that looks American", "876-555-0199"],
    ["another Caribbean number", "+1 809-555-0199"],
    ["British", "+44 20 7946 0958"],
    ["foreign in an American shape", "+44 718 555 0199"],
    ["foreign in brackets", "+44 (718) 555 0199"],
    ["foreign with 011", "011 718 555 0199"],
    ["a service code", "718-911-0199"],
    ["an impossible area", "118-555-0199"],
    ["undivided digits", "7185550199"],
    ["a card number", "4111-718-555-0199"],
    ["part of a longer number", "718-555-0199-4432"],
    ["part of a link", "https://x.example/718-555-0199"],
    ["foreign after two spaces", "+44  718 555 0199"],
    ["foreign after a tab", "+44\t718 555 0199"],
    ["foreign after a hard space", "+44\u00a0718 555 0199"],
    ["foreign on the line above", "+44\n718 555 0199"],
    ["foreign with 00", "0044 718 555 0199"],
    ["foreign with a trunk 0", "+44 (0) 718-555-0199"],
    ["foreign with a dash", "+44 - 718 555 0199"],
    ["foreign with four digits", "+1234  718-555-0199"],
    ["before a slash", "718-555-0199/00"],
    ["with a hidden character and a digit", "718-555-0199\u200b5"],
    ["with another script's digit in front", "\uff11718-555-0199"],
    ["with an Arabic digit in front", "\u0663718-555-0199"],
    ["part of a word", "ref718-555-0199"],
    ["other scripts' digits", "\u0667\u0661\u0668-555-0199"],
    ["a hidden character", "718-555\u200b-0199"],
  ])("refuses %s", (_, phone) => {
    expect(phoneCandidates(`Call ${phone} today`)).toEqual([]);
  });

  it("lists a number once and only the first few", () => {
    expect(phoneCandidates("718-555-0199 or (718) 555-0199")).toEqual(["718-555-0199"]);
    const many = Array.from({ length: 9 }, (_, i) => `718-555-010${i}`);
    expect(phoneCandidates(many.join("\n"))).toEqual(many.slice(0, MAX_CANDIDATES));
  });
});

describe("the numbers in ordinary emails", () => {
  it.each<[string, string, string[]]>([
    [
      "a signature with an extension and a fax",
      "Dear Rose,\n\nYour visit with Dr. Patel is Tuesday, January 5 at 2:00 PM.\n\nKaren Lee, Office Manager\nPatel Family Medicine\n450 East 29th Street, New York, NY 10016\nPhone: (212) 555-0188 ext. 204\nFax: (212) 555-0199",
      ["(212) 555-0188 ext 204", "(212) 555-0199"],
    ],
    [
      "a signature on one line",
      "Reminder of your appointment.\n\nNYU Eye Associates | 550 First Ave, NY 10016 | 212-555-0188 | www.eye.example",
      ["212-555-0188"],
    ],
    [
      "a ZIP code before it",
      "See you soon.\nBrooklyn Dental, 88 Court St, Brooklyn NY 11201 718-555-0142",
      ["718-555-0142"],
    ],
    [
      "days and hours after it",
      "Our phone number has changed. The new number is 718-555-0142, Mon-Fri 9-5.",
      ["718-555-0142"],
    ],
    [
      "hours right after it",
      "Our phone number has changed. Call 718-555-0142 9am-5pm, Monday to Friday.",
      ["718-555-0142"],
    ],
    [
      "a key to press",
      "We have a new phone system. Please call 718-555-0142 and press 2 for appointments.",
      [],
    ],
    ["a menu option", "To cancel or reschedule call 718-555-0142 (option 1).", []],
    [
      "dots, a fax and hours",
      "Hearing Clinic\nT 718.555.0142  F 718.555.0143\nMon - Fri 8:30 - 4:30",
      ["718.555.0142", "718.555.0143"],
    ],
    [
      "a short extension",
      "Any questions, call me at 718-555-0142 x12.\nThanks, Maria",
      ["718-555-0142 ext 12"],
    ],
    [
      "a date and a suite above it",
      "Appointment: 01/05/2027 2:00 PM\nLocation: 88 Court St Suite 1200\n718-555-0142\nReply STOP to opt out",
      ["718-555-0142"],
    ],
  ])("are read right with %s", (_, body, phones) => {
    expect(phoneCandidates(ownWords(body))).toEqual(phones);
  });
});

describe("phoneKey", () => {
  it("ignores punctuation and the leading 1, and keeps the extension", () => {
    for (const phone of ["718-555-0199", "+1 (718) 555.0199", "7185550199"]) {
      expect(phoneKey(phone)).toBe("7185550199");
    }
    for (const phone of ["718-555-0199 ext. 12", "+1 718 555 0199 x12", "7185550199 EXT 12"]) {
      expect(phoneKey(phone)).toBe("7185550199 ext 12");
    }
    expect(phoneKey("911")).toBe("911");
    expect(phoneKey("+44 20 7946 0958")).toBe("+442079460958");
    expect(phoneKey("718-555-0199 88")).not.toBe(phoneKey("718-555-0199"));
  });
});

describe("ownWords", () => {
  const OWN = "See you Tuesday.\n\nDr. Patel\n718-555-0199";

  it.each([
    "> Call 718-555-0100",
    "On Mon, Nov 16, 2026 at 9:00 AM Tom <tom@x.example> wrote:\nCall 718-555-0100",
    "On Mon, Nov 16, 2026 at 9:00 AM Tom\n<tom@x.example> wrote:\nCall 718-555-0100",
    "-----Original Message-----\nCall 718-555-0100",
    "---------- Forwarded message ---------\nCall 718-555-0100",
    "Begin forwarded message:\nCall 718-555-0100",
    "From: Tom <tom@x.example>\nSent: Monday\nCall 718-555-0100",
    "________________________________\nCall 718-555-0100",
  ])("keeps a signature and drops the quoted part: %s", (quoted) => {
    expect(ownWords(`${OWN}\n\n${quoted}`)).toBe(OWN);
  });

  it("keeps ordinary lines that begin like a quote", () => {
    const text = "On Tuesday we close early.\nFrom: 9 to 5\nCall 718-555-0199";
    expect(ownWords(text)).toBe(text);
  });
});
