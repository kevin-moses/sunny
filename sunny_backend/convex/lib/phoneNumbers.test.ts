import { describe, expect, it } from "vitest";
import { MAX_CANDIDATES, dialledDigits, ownWords, phoneCandidates } from "./phoneNumbers";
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
    "718-555-0199 ext. 12",
    "718-555-0199 x12",
  ])("copies %s exactly, in a form the display accepts", (phone) => {
    expect(phoneCandidates(`Please call us at ${phone}.`)).toEqual([phone]);
    expect(cleanPhone(phone)).toBe(phone);
  });

  it("finds a number after a zip code or a label", () => {
    expect(phoneCandidates("Brooklyn, NY 11215 718-555-0199")).toEqual(["718-555-0199"]);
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

describe("dialledDigits", () => {
  it("ignores punctuation, the leading 1 and an extension", () => {
    for (const phone of ["718-555-0199", "+1 (718) 555.0199", "7185550199 ext. 12"]) {
      expect(dialledDigits(phone)).toBe("7185550199");
    }
    expect(dialledDigits("911")).toBe("911");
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
