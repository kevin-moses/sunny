import { describe, expect, test } from "vitest";
import { cleanPlace } from "./mailEventDetails";
import { SAFETY_UNSETTLED } from "./mailJudge";
import {
  appointment,
  facts,
  invite,
  kinds,
  newAppointment,
  planOf,
} from "./mailPolicyFixtures.helpers";
import type { AppointmentDecision, AppointmentRef, MailVerdict, PolicyFacts } from "./mailTypes";

const PROPOSED = { kind: "physical_therapy", date: "2026-12-10", time: "14:15" } as const;
const PLACE = "12 Canal Street, Suite 4, Springfield, NY 10001";
const DATA = { date: "2026-12-10", time: "14:15", durationMinutes: 50, place: PLACE };

function trusted(overrides: Partial<PolicyFacts> = {}): PolicyFacts {
  return facts({ trusted: true, ...overrides });
}

function cancel(
  previous: AppointmentRef,
  decision: AppointmentDecision | null = null,
): MailVerdict {
  return { kind: "appointment", change: "cancel", previous, decision };
}

const PT_VISIT: AppointmentRef = { kind: "physical_therapy", date: "2026-11-20", time: "14:00" };

describe("an email Sunny is not sure about", () => {
  const unknown: MailVerdict = { kind: "needs_decision", reason: "unknown_sender" };

  test("names the appointment, does not say scam and says how to trust the sender", () => {
    const [effect] = planOf(unknown, facts(), { mentioned: PROPOSED }).effects;
    expect(effect).toMatchObject({
      kind: "escalate",
      reason: "unknown_sender",
      push: true,
      proposed: PROPOSED,
      notice:
        "Sunny is not sure who sent this email, so it changed nothing. It mentions Physical therapy, Thursday, December 10 at 2:15 PM. If you know the sender, tell Sunny in chat to trust them.",
    });
  });

  test("does not offer trust for a sender Gmail did not verify", () => {
    const sender = { name: "x", address: "x@x.example", authenticated: false };
    const [effect] = planOf(unknown, facts({ sender })).effects;
    expect(effect).toMatchObject({
      notice:
        "Sunny is not sure who sent this email, so it changed nothing. Gmail could not verify the sender, so please look at it in Gmail.",
    });
  });

  test("the unsettled safety line offers trust, other decisions keep their line", () => {
    const other: MailVerdict = { kind: "needs_decision", reason: "other" };
    expect(planOf(other, facts(), { rule: SAFETY_UNSETTLED }).effects[0]).toMatchObject({
      notice:
        "Sunny is not sure about this email, so it changed nothing. If you know the sender, tell Sunny in chat to trust them.",
    });
    expect(planOf(other, facts(), { rule: "otherwise" }).effects[0]).toMatchObject({
      notice: "This email needs a decision.",
    });
  });

  test("a suspicious email carries the appointment it mentions", () => {
    const verdict: MailVerdict = { kind: "suspicious", suspicion: "scam" };
    const [effect] = planOf(verdict, trusted(), { mentioned: PROPOSED }).effects;
    expect(effect).toMatchObject({ kind: "escalate", reason: "scam", proposed: PROPOSED });
  });
});

describe("appointments from a trusted sender", () => {
  test("the daily limit does not hold them back", () => {
    const busy = trusted({ calendarChangesToday: 5 });
    expect(kinds(planOf(newAppointment(), busy).effects)).toEqual(["add_event", "tell_caregivers"]);
  });

  test("a reply that is needed is added to the post without a push", () => {
    const verdict = { ...newAppointment(), decision: "reply_needed" } as MailVerdict;
    const [add, post] = planOf(verdict, trusted()).effects;
    expect(add?.kind).toBe("add_event");
    expect(post).toMatchObject({
      kind: "tell_caregivers",
      push: false,
      notice:
        "Sunny added Hearing appointment, Thursday, December 10 at 2:15 PM, to the calendar. The email also asks a question that needs an answer.",
    });
  });

  test("another decision still asks the caregivers", () => {
    const verdict = { ...newAppointment(), decision: "bill_or_payment" } as MailVerdict;
    expect(kinds(planOf(verdict, trusted()).effects)).toEqual([
      "add_event",
      "escalate:bill_or_payment:true",
    ]);
  });

  test.each(["home_service", "phone_call"] as const)("a %s still asks", (kind) => {
    expect(planOf(newAppointment({ kind }), trusted()).rule).toBe("new-caregiver-confirms");
  });

  test("an overlap with another event still asks", () => {
    const verdict = newAppointment({ date: "2026-11-24", time: "10:45" });
    expect(planOf(verdict, trusted()).rule).toBe("new-conflict");
  });
});

describe("a cancellation from a trusted sender", () => {
  test("takes the one matching event off and tells the caregivers with a push", () => {
    const { rule, effects } = planOf(cancel(PT_VISIT), trusted());
    expect(rule).toBe("cancel-remove");
    expect(effects).toEqual([
      { kind: "cancel_event", eventId: "evt_pt" },
      expect.objectContaining({
        kind: "tell_caregivers",
        push: true,
        title: "Sunny took an appointment off the calendar",
        notice:
          "Sunny took Physical therapy, Friday, November 20 at 2:00 PM, off the calendar, because the sender cancelled it. Tell Sunny in chat to add it back if that is wrong.",
      }),
    ]);
  });

  test("with no matching event is a post without a push", () => {
    const { rule, effects } = planOf(cancel({ ...PT_VISIT, date: "2026-11-25" }), trusted());
    expect(rule).toBe("cancel-not-on-calendar");
    expect(effects).toEqual([
      expect.objectContaining({
        kind: "tell_caregivers",
        push: false,
        notice:
          "The sender cancelled Physical therapy, Wednesday, November 25 at 2:00 PM. Sunny found no matching event on the calendar and changed nothing.",
      }),
    ]);
  });

  const [, pt] = facts().events;
  test.each<[string, MailVerdict, Partial<PolicyFacts>]>([
    ["without a time", cancel({ ...PT_VISIT, time: null }), {}],
    ["of a repeating event", cancel(PT_VISIT), { events: [{ ...pt!, repeating: true }] }],
    ["that matches two events", cancel(PT_VISIT), { events: [pt!, { ...pt!, eventId: "evt_2" }] }],
    ["at the time of an event with another title", cancel({ ...PT_VISIT, kind: "dentist" }), {}],
    [
      "of a visit to the home",
      cancel({ kind: "home_service", date: "2026-11-20", time: "14:00" }),
      { events: [{ ...pt!, title: "Home service visit" }] },
    ],
    [
      "whose linked event is now at another time",
      cancel({ ...PT_VISIT, time: "09:00" }),
      { ics: invite({ method: "CANCEL" }), linked: { eventId: "evt_pt", occurs: true } },
    ],
  ])("%s asks as for any sender", (_, verdict, overrides) => {
    const { rule, effects } = planOf(verdict, trusted(overrides));
    expect(rule).toBe("cancel");
    expect(kinds(effects)).toEqual(["escalate:cancellation:true"]);
  });
});

describe("the length and address from calendar data", () => {
  const untimed = newAppointment({ kind: "physical_therapy", durationMinutes: null });

  test("fill in a new event for a trusted sender", () => {
    expect(planOf(untimed, trusted({ calendarData: DATA })).effects[0]).toMatchObject({
      kind: "add_event",
      appointment: { durationMinutes: 50 },
      appointmentKey: "appt:2026-12-10:14:15:physical therapy",
      place: PLACE,
    });
  });

  test("are not used when they start at another time", () => {
    const calendarData = { ...DATA, time: "15:15" };
    const [add] = planOf(untimed, trusted({ calendarData })).effects;
    expect(add).toMatchObject({ appointment: { durationMinutes: null } });
    expect(add).not.toHaveProperty("place");
  });

  test("are never used for a sender nobody trusts", () => {
    const own = facts({ calendarData: DATA, ics: invite({ location: PLACE }) });
    const [add] = planOf(untimed, own).effects;
    expect(add).toMatchObject({ kind: "add_event", appointment: { durationMinutes: null } });
    expect(add).not.toHaveProperty("place");
  });

  test("an attached invitation gives the address too", () => {
    const withInvite = trusted({ ics: invite({ location: PLACE }) });
    expect(planOf(newAppointment(), withInvite).effects[0]).toMatchObject({ place: PLACE });
  });

  test("a move takes the address when there is one", () => {
    const moved: MailVerdict = {
      kind: "appointment",
      change: "reschedule",
      previous: PT_VISIT,
      appointment: appointment({ kind: "physical_therapy", durationMinutes: null }),
      decision: null,
    };
    expect(planOf(moved, trusted({ calendarData: DATA })).effects[0]).toMatchObject({
      kind: "reschedule_event",
      place: PLACE,
      appointment: { durationMinutes: 50 },
    });
    expect(planOf(moved, trusted()).effects[0]).not.toHaveProperty("place");
  });

  test("a length Sunny would refuse is left out", () => {
    const calendarData = { ...DATA, durationMinutes: 1440 };
    expect(planOf(untimed, trusted({ calendarData })).effects[0]).toMatchObject({
      kind: "add_event",
      appointment: { durationMinutes: null },
      place: PLACE,
    });
  });
});

describe("cleanPlace", () => {
  test.each([
    [" 12 Canal Street,\n Suite 4 ", "12 Canal Street, Suite 4"],
    [
      "4521 14th Avenue, Suite 210, Brooklyn, NY 11219-3456",
      "4521 14th Avenue, Suite 210, Brooklyn, NY 11219-3456",
    ],
    ["12 Canal Street, call 212-555-0142", null],
    ["12 Canal Street (two one two, five five five, zero one four two)", null],
    ["https://clinicplatform.example/rooms/4", null],
    ["clinicplatform.example/rooms/4", null],
    ["   ", null],
  ])("%j becomes %j", (text, expected) => {
    expect(cleanPlace(text)).toBe(expected);
  });

  test("is cut to the length an event place may have", () => {
    expect(cleanPlace("Main Street ".repeat(60))?.length).toBeLessThanOrEqual(300);
  });
});
