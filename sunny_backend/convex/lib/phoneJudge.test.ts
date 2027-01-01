import { describe, expect, it } from "vitest";
import { email } from "./mailFixtures.helpers";
import type { Triaged } from "./mailTypes";
import { NO_USAGE } from "./mailTypes";
import { FLAGS } from "./jevQuestions";
import {
  appointmentOffice,
  decidePhone,
  mayOfferPhone,
  phoneQuestions,
  phoneState,
} from "./phoneJudge";
import type { PhoneContact, PhoneReading } from "./phoneJudge";

function contact(name: string, phone: string | null = null): PhoneContact {
  return { target: { kind: "office", name }, category: "place", phone };
}

const PATEL = contact("Dr. Patel", "718-555-0177");
const PHARMACY = contact("Pharmacy");

function reading(phone: string, fields: Partial<PhoneReading> = {}): PhoneReading {
  return { phone, contact: PATEL, forCalls: "yes", changed: "no", ...fields };
}

function triaged(fields: Partial<Triaged> = {}): Triaged {
  return {
    verdict: { kind: "needs_decision", reason: "other" },
    summary: "",
    rule: "otherwise",
    mentioned: null,
    classifier: { name: "jev", usage: NO_USAGE },
    answers: Object.fromEntries(FLAGS.map((flag) => [flag, 0.02])),
    ...fields,
  };
}

describe("decidePhone", () => {
  it.each<[string, PhoneReading[], string | null]>([
    ["no-number-to-call", [], null],
    ["no-number-to-call", [reading("718-555-0199", { contact: null })], null],
    ["no-number-to-call", [reading("718-555-0199", { forCalls: "unsure" })], null],
    [
      "several-contacts",
      [reading("718-555-0199"), reading("718-555-0100", { contact: PHARMACY })],
      null,
    ],
    [
      "one-changed-number",
      [reading("718-555-0177"), reading("718-555-0199", { changed: "yes" })],
      "718-555-0199",
    ],
    ["number-they-have", [reading("(718) 555-0177", { changed: "yes" })], null],
    ["number-they-have", [reading("718-555-0177"), reading("718-555-0199")], null],
    ["one-number", [reading("718-555-0199", { changed: "unsure" })], "718-555-0199"],
    [
      "several-numbers",
      [reading("718-555-0199", { changed: "yes" }), reading("718-555-0100", { changed: "yes" })],
      null,
    ],
  ])("%s", (rule, readings, phone) => {
    const found = decidePhone(readings);
    expect(found.rule).toBe(rule);
    expect(found.offer?.phone ?? null).toBe(phone);
  });

  it("says a number changed only when Jev is sure", () => {
    expect(decidePhone([reading("718-555-0199", { changed: "yes" })]).offer!.saysChanged).toBe(
      true,
    );
    expect(decidePhone([reading("718-555-0199", { changed: "unsure" })]).offer!.saysChanged).toBe(
      false,
    );
  });
});

describe("mayOfferPhone", () => {
  const from = (address: string, authenticated = true) => ({
    sender: { name: "Clinic", address, authenticated },
  });

  it("needs a verified sender with a plain address and an email cleared of every scam sign", () => {
    expect(mayOfferPhone(from("a@clinic.example"), triaged())).toBe(true);
    expect(mayOfferPhone(from("a@clinic.example", false), triaged())).toBe(false);
    expect(mayOfferPhone(from("a@xn--clnic-gva.example"), triaged())).toBe(false);
    expect(mayOfferPhone(from("a@cl\u0456nic.example"), triaged())).toBe(false);
    expect(mayOfferPhone(from("a@clinic.example"), triaged({ answers: null }))).toBe(false);
    for (const p of [0.5, 0.95]) {
      const answers = { ...triaged().answers, asks_private_details: p };
      expect(mayOfferPhone(from("a@clinic.example"), triaged({ answers }))).toBe(false);
    }
  });
});

describe("appointmentOffice", () => {
  const appointment = { kind: "dentist", date: "2026-12-10", time: "14:15", durationMinutes: null };

  it("names the office in Sunny's words for a booked appointment only", () => {
    const booked = { kind: "appointment", change: "new", appointment, decision: null } as const;
    expect(appointmentOffice(triaged({ verdict: booked as Triaged["verdict"] }))).toBe("Dentist");
    expect(appointmentOffice(triaged())).toBeNull();
    const meal = { ...booked, appointment: { ...appointment, kind: "meal" } };
    expect(appointmentOffice(triaged({ verdict: meal as Triaged["verdict"] }))).toBeNull();
  });
});

describe("the request", () => {
  it("shows Jev the sender's own words and the names of the contacts, not their numbers", () => {
    const state = phoneState(email({ text: "Call 718-555-0199\n> Call 718-555-0100" }));
    expect(state.email.body).toBe("Call 718-555-0199");
    const text = JSON.stringify(phoneQuestions(["718-555-0199"], [PATEL]));
    expect(text).not.toContain("0177");
  });
});
