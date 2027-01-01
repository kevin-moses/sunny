import { describe, expect, test, vi } from "vitest";
import { appointmentDetails, cleanPlace } from "./mailEventDetails";
import { hasLink } from "./mailProse";
import {
  appointment,
  facts,
  invite,
  kinds,
  newAppointment,
  planOf,
} from "./mailPolicyFixtures.helpers";
import type {
  AppointmentDecision,
  AppointmentReading,
  AppointmentRef,
  CalendarLink,
  EventDetails,
  IcsEvent,
  MailVerdict,
  PolicyFacts,
} from "./mailTypes";

const PLACE = "12 Canal Street, Suite 4, Springfield, NY 10001";
const DETAILS = { durationMinutes: 50, place: PLACE };
const READING: AppointmentReading = {
  change: "new",
  kind: "physical_therapy",
  when: { date: "2026-12-10", time: "14:15" },
  previous: null,
};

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
    const [effect] = planOf(unknown, facts(), READING).effects;
    expect(effect).toMatchObject({
      kind: "escalate",
      reason: "unknown_sender",
      push: true,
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

  test("the unsettled safety line offers trust only when nobody trusts the sender yet", () => {
    const unsettled: MailVerdict = { kind: "needs_decision", reason: "other", doubt: "safety" };
    expect(planOf(unsettled, facts()).effects[0]).toMatchObject({
      notice:
        "Sunny is not sure about this email, so it changed nothing. If you know the sender, tell Sunny in chat to trust them.",
    });
    const [asked] = planOf(unsettled, trusted(), READING).effects;
    expect(asked).toMatchObject({
      notice:
        "A caregiver trusts this sender, but something in the email looks unusual, such as a request for private details or a payment, so Sunny changed nothing. It mentions Physical therapy, Thursday, December 10 at 2:15 PM. Please look at it in Gmail, and tell Sunny in chat if the calendar should change.",
    });
    expect(planOf({ kind: "needs_decision", reason: "other" }, facts()).effects[0]).toMatchObject({
      notice: "This email needs a decision.",
    });
  });

  test.each<[Partial<AppointmentReading>, string]>([
    [
      { previous: null },
      "moved to Thursday, December 10 at 2:15 PM, but Sunny could not read which one.",
    ],
    [
      { previous: { date: "2026-11-20", time: null }, when: null },
      "on Friday, November 20 moved, but Sunny could not read the new time.",
    ],
    [
      { previous: null, when: { date: "2026-12-10", time: null } },
      "moved, but Sunny could not read the new time.",
    ],
  ])("a move Sunny cannot place says what is missing: %j", (reading, says) => {
    const moved: MailVerdict = { kind: "needs_decision", reason: "other", doubt: "which_moved" };
    const [asked] = planOf(moved, trusted(), {
      ...READING,
      change: "reschedule",
      ...reading,
    }).effects;
    expect(asked).toMatchObject({ notice: expect.stringContaining(says) });
  });
});

describe("appointments from a trusted sender", () => {
  test("the daily limit does not hold them back", () => {
    const busy = trusted({ calendarChangesToday: 5 });
    expect(kinds(planOf(newAppointment(), busy).effects)).toEqual(["add_event", "tell_caregivers"]);
  });

  test("only the calendar changes of other senders count toward the daily limit", () => {
    const counts = (verdict: MailVerdict, given: PolicyFacts) =>
      planOf(verdict, given).countsTowardDailyLimit;
    expect(counts(newAppointment(), facts())).toBe(true);
    expect(counts(newAppointment(), trusted())).toBe(false);
    expect(counts(newAppointment(), facts({ calendarChangesToday: 5 }))).toBe(false);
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
          "The sender cancelled Physical therapy, Wednesday, November 25 at 2:00 PM. Sunny's calendar has no upcoming event that day, so Sunny changed nothing.",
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

describe("a cancellation that names no single event", () => {
  const pt = facts().events[1]!;
  const day = [
    { ...pt, eventId: "evt_1", title: "Lunch", time: "12:00" },
    { ...pt, eventId: "evt_2", title: "Haircut", time: "13:00" },
    { ...pt, eventId: "evt_3", title: "Bridge club", time: "15:00" },
    { ...pt, eventId: "evt_4", title: "Dinner", time: "18:00" },
  ];

  test.each<[string, AppointmentRef, PolicyFacts["events"], string]>([
    [
      "of an unnamed kind",
      { kind: "other", date: "2026-11-20", time: "14:00" },
      [pt],
      "On the calendar that day: Physical therapy at 2:00 PM.",
    ],
    [
      "at a slightly different time",
      { ...PT_VISIT, time: "14:15" },
      [pt],
      "On the calendar that day: Physical therapy at 2:00 PM.",
    ],
    [
      "without a time",
      { ...PT_VISIT, time: null },
      day,
      "On the calendar that day: Lunch at 12:00 PM, Haircut at 1:00 PM, Bridge club at 3:00 PM, and 1 more.",
    ],
  ])("%s is asked about with that day's events", (_, previous, events, names) => {
    const { rule, effects } = planOf(cancel(previous), trusted({ events }));
    expect(rule).toBe("cancel");
    expect(effects).toEqual([
      expect.objectContaining({
        kind: "escalate",
        push: true,
        eventId: null,
        notice: expect.stringContaining(names),
      }),
    ]);
  });
});

test("a cancellation later than the dates Sunny looks at is asked about", () => {
  const { rule } = planOf(cancel({ ...PT_VISIT, date: "2030-01-10" }), trusted({ events: [] }));
  expect(rule).toBe("cancel");
});

test("a match without an exact time names the other events of that day", () => {
  const pt = facts().events[1]!;
  const lunch = { ...pt, eventId: "evt_lunch", title: "Lunch", time: "12:00" };
  const { effects } = planOf(cancel({ ...PT_VISIT, time: null }), trusted({ events: [pt, lunch] }));
  expect(effects).toEqual([
    expect.objectContaining({
      kind: "escalate",
      eventId: pt.eventId,
      notice: expect.stringContaining("Also on the calendar that day: Lunch at 12:00 PM."),
    }),
  ]);
});

describe("the length and address Sunny was given", () => {
  const untimed = newAppointment({ kind: "physical_therapy", durationMinutes: null });

  test("fill in a new event", () => {
    expect(planOf(untimed, trusted({ details: DETAILS })).effects[0]).toMatchObject({
      kind: "add_event",
      appointment: { durationMinutes: 50 },
      appointmentKey: "appt:2026-12-10:14:15:physical therapy",
      place: PLACE,
    });
    expect(planOf(untimed, trusted()).effects[0]).not.toHaveProperty("place");
  });

  test("fill in a move", () => {
    const moved: MailVerdict = {
      kind: "appointment",
      change: "reschedule",
      previous: PT_VISIT,
      appointment: appointment({ kind: "physical_therapy", durationMinutes: null }),
      decision: null,
    };
    expect(planOf(moved, trusted({ details: DETAILS })).effects[0]).toMatchObject({
      kind: "reschedule_event",
      place: PLACE,
      appointment: { durationMinutes: 50 },
    });
    expect(planOf(moved, trusted()).effects[0]).not.toHaveProperty("place");
  });
});

describe("appointmentDetails", () => {
  const untimed = newAppointment({ kind: "physical_therapy", durationMinutes: null });
  const slot = { date: "2026-12-10", time: "14:15" };
  const linked = (details: Partial<EventDetails>): CalendarLink => ({
    kind: "template",
    details: { ...slot, ...DETAILS, ...details },
  });
  const given = (calendarLinks: CalendarLink[], ics: IcsEvent | null = null, verdict = untimed) =>
    appointmentDetails({ ics, calendarLinks }, verdict, "America/New_York");

  test("come from a calendar link with the appointment's start", async () => {
    expect(await given([linked({})])).toEqual(DETAILS);
    expect(await given([linked({ time: "15:15" })])).toEqual({
      durationMinutes: null,
      place: null,
    });
  });

  test("come from an attached invitation first", async () => {
    const ics = invite({ location: PLACE, durationMinutes: 30 });
    expect(await given([linked({ place: "Elsewhere" })], ics)).toEqual({
      durationMinutes: 30,
      place: PLACE,
    });
    expect(await given([linked({})], invite({ location: "call 212-555-0142" }))).toMatchObject({
      place: PLACE,
    });
  });

  test("leave out a length Sunny would refuse", async () => {
    expect(await given([linked({ durationMinutes: 1440 })])).toEqual({
      durationMinutes: null,
      place: PLACE,
    });
  });

  test.each<[string, MailVerdict]>([
    ["a cancellation", cancel(PT_VISIT)],
    ["a suspicious email", { kind: "suspicious", suspicion: "scam" }],
  ])("are not looked for in %s", async (_, verdict) => {
    expect(await given([linked({})], null, verdict)).toBeNull();
  });

  test.each<[string, Partial<IcsEvent>, number]>([
    ["both a length and a place", { location: PLACE, durationMinutes: 30 }, 0],
    ["no length", { location: PLACE, durationMinutes: null }, 1],
    ["no place", { location: null, durationMinutes: 30 }, 1],
  ])("with an invitation that has %s request the file %s times", async (_, event, times) => {
    const fetched = vi.fn(async () => new Response(null, { status: 404 }));
    vi.stubGlobal("fetch", fetched);
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    const file: CalendarLink = { kind: "file", url: "https://clinicplatform.example/v1.ics" };
    await given([file], invite(event));
    expect(fetched).toHaveBeenCalledTimes(times);
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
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

  test("drops a place too long to check, without a long search", () => {
    const started = performance.now();
    expect(cleanPlace("a.".repeat(50_000))).toBeNull();
    expect(cleanPlace(`${"Main Street ".repeat(8_000)}call 212-555-0142`)).toBeNull();
    expect(hasLink("a.".repeat(50_000))).toBe(false);
    expect(performance.now() - started).toBeLessThan(200);
  });

  test("is cut to the length an event place may have", () => {
    expect(cleanPlace("Main Street ".repeat(60))?.length).toBeLessThanOrEqual(300);
  });
});
