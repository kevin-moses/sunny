import {
  APPOINTMENT_KINDS,
  APPOINTMENT_TITLES,
  SENIOR_SENTENCES,
  appointmentTitle,
} from "./mailTypes";
import { APPOINTMENT_KIND_NAMES } from "./mailConstants";
import type {
  Appointment,
  AppointmentDecision,
  AppointmentDetails,
  AppointmentKind,
  AppointmentReading,
  AppointmentRef,
  CalendarEventFact,
  CaregiverConfirms,
  Doubt,
  EscalationReason,
  IcsEvent,
  MailDraft,
  MailEffect,
  MailVerdict,
  PolicyFacts,
  Proposed,
  Triaged,
} from "./mailTypes";
import { firstMatch } from "./firstMatch";
import { titleWords } from "./eventTitles";
import type { CheckedAppointment } from "./mailAppointments";
import { appointmentKey } from "./mailLinks";
import { situationOf } from "./mailSituation";
import type { Case, SituationOf } from "./mailSituation";
import { caregiverMessage, described, when } from "./mailProse";
import { noteExpiry } from "./seniorNotes";
import { DAY_MS, dateLabel, formatTime12, weekdayName } from "./time";

const STALE_AFTER_MS = DAY_MS;
export const MAX_CALENDAR_CHANGES_PER_DAY = 5;
export const MAX_NOTES_PER_DAY = 3;
const CALENDAR_CHANGES: readonly MailEffect["kind"][] = [
  "add_event",
  "reschedule_event",
  "cancel_event",
];
const DAILY_LIMIT = `the daily limit of ${MAX_CALENDAR_CHANGES_PER_DAY} calendar changes from email was reached`;

const CONFIRMED = APPOINTMENT_KIND_NAMES.flatMap((kind) => {
  const { title, caregiverConfirms } = APPOINTMENT_KINDS[kind];
  return caregiverConfirms === null ? [] : [{ title, caregiverConfirms }];
});

const UNCONFIRMED_WORDS = new Set(
  [...APPOINTMENT_TITLES]
    .filter((title) => !CONFIRMED.some((k) => k.title === title))
    .flatMap((title) => [...titleWords(title)]),
);

const CONFIRMING_WORDS = CONFIRMED.map(({ title, caregiverConfirms }) => ({
  words: [...titleWords(title)].filter((word) => !UNCONFIRMED_WORDS.has(word)),
  caregiverConfirms,
}));

function confirmsMove(kind: AppointmentKind, eventTitle: string): CaregiverConfirms | null {
  const words = titleWords(eventTitle);
  return (
    APPOINTMENT_KINDS[kind].caregiverConfirms ??
    CONFIRMING_WORDS.find((k) => k.words.some((word) => words.has(word)))?.caregiverConfirms ??
    null
  );
}

export function isStale(facts: { receivedAt: number; now: number }): boolean {
  return facts.receivedAt < facts.now - STALE_AFTER_MS;
}

interface Context {
  facts: PolicyFacts;
  reading: AppointmentReading | null;
  mentioned: Proposed | null;
  stale: boolean;
  atDailyLimit: boolean;
  atNoteLimit: boolean;
}

const ALSO_NEEDS: Record<AppointmentDecision, string> = {
  cancellation: "The email also mentions a cancellation.",
  bill_or_payment: "The email is also about a bill or a payment.",
  account_or_credentials: "The email is also about the security of an account.",
  reply_needed: "The email also asks a question that needs an answer.",
  legal_or_government: "The email is also from a government, court or tax office.",
  health_result: "The email is also about medical test results.",
  home_visit: "The email also says someone will come to the home.",
  other: "The email may also need a reply, a payment or a decision.",
};

interface Row<S> {
  id: string;
  plan: (s: S, c: Context) => MailDraft[] | null;
}

export interface Plan {
  rule: string;
  effects: MailEffect[];
  countsTowardDailyLimit: boolean;
}

function proposal(appointment: Proposed | null): Proposed | null {
  if (appointment === null) return null;
  const { kind, date, time } = appointment;
  return { kind, date, time };
}

function escalate(
  reason: EscalationReason,
  line: string,
  eventId: string | null,
  appointment: Proposed | null,
): MailDraft {
  return { kind: "escalate", reason, line, push: true, eventId, proposed: proposal(appointment) };
}

function tell(line: string): MailDraft {
  return { kind: "tell_caregivers", line, push: false };
}

function notMoved(
  match: CalendarEventFact,
  appointment: Appointment,
  because: string,
  ask: string,
): string {
  return `Sunny did not move ${match.title}, ${when(match.date, match.time)}, to ${when(appointment.date, appointment.time)}, because ${because}. Tell Sunny in chat to move it${ask}.`;
}

function placed({ details }: PolicyFacts): { place?: string } {
  const place = details?.place ?? null;
  return place === null ? {} : { place };
}

function withLength(verdict: MailVerdict, details: AppointmentDetails | null): MailVerdict {
  if (verdict.kind !== "appointment" || verdict.change === "cancel") return verdict;
  const { appointment } = verdict;
  const durationMinutes = appointment.durationMinutes ?? details?.durationMinutes ?? null;
  return { ...verdict, appointment: { ...appointment, durationMinutes } };
}

function unsureLine(doubt: string, { facts, mentioned }: Context, next: string): string {
  const mentions =
    mentioned === null ? "" : ` It mentions ${described({ ...mentioned, durationMinutes: null })}.`;
  const unverified = "Gmail could not verify the sender, so please look at it in Gmail.";
  return `${doubt}${mentions} ${facts.sender.authenticated ? next : unverified}`;
}

const OFFER_TRUST = "If you know the sender, tell Sunny in chat to trust them.";

function dayAndTime({ date, time }: { date: string; time: string | null }): string {
  return time === null ? `${weekdayName(date)}, ${dateLabel(date)}` : when(date, time);
}

function movedDoubt(reading: AppointmentReading | null): string {
  const from = reading?.previous ?? null;
  const to = reading?.when ?? null;
  if (to !== null && to.time !== null && from === null) {
    return `The email says an appointment moved to ${dayAndTime(to)}, but Sunny could not read which one.`;
  }
  const which = from === null ? "" : ` on ${dayAndTime(from)}`;
  return `The email says an appointment${which} moved, but Sunny could not read the new time.`;
}

const CHECK_CALENDAR =
  "Sunny changed nothing for it. Please check the calendar and tell Sunny in chat what to change.";

const DOUBT_LINES: Record<Doubt, (c: Context) => string> = {
  safety: (c) =>
    c.facts.trusted
      ? unsureLine(
          "A caregiver trusts this sender, but something in the email looks unusual, such as a request for private details or a payment, so Sunny changed nothing.",
          c,
          "Please look at it in Gmail, and tell Sunny in chat if the calendar should change.",
        )
      : unsureLine("Sunny is not sure about this email, so it changed nothing.", c, OFFER_TRUST),
  which_cancelled: () =>
    `The email says an appointment was cancelled, but Sunny could not read which one. ${CHECK_CALENDAR}`,
  which_moved: (c) => `${movedDoubt(c.reading)} ${CHECK_CALENDAR}`,
};

function needsDecisionLine({ reason, doubt }: SituationOf<"needs_decision">, c: Context): string {
  if (doubt !== null) return DOUBT_LINES[doubt](c);
  return reason === "unknown_sender"
    ? unsureLine("Sunny is not sure who sent this email, so it changed nothing.", c, OFFER_TRUST)
    : "This email needs a decision.";
}

function asked(appointment: Appointment): string {
  return when(appointment.date, appointment.time);
}

function cancelledSlot({ kind, date, time }: AppointmentRef): string {
  return time === null
    ? `${appointmentTitle(kind, time)} on ${dateLabel(date)}`
    : `${appointmentTitle(kind, time)}, ${when(date, time)}`;
}

const MAX_NAMED_EVENTS = 3;

function onThatDay(label: string, events: CalendarEventFact[]): string {
  if (events.length === 0) return "";
  const named = events
    .slice(0, MAX_NAMED_EVENTS)
    .map(({ title, time }) => `${title} at ${formatTime12(time)}`);
  const more = events.length - named.length;
  const rest = more === 0 ? "" : `, and ${more} more`;
  return ` ${label}: ${named.join(", ")}${rest}.`;
}

function askToCancel(match: CalendarEventFact, sameDay: CalendarEventFact[]): MailDraft[] {
  const others = sameDay.filter((event) => event !== match);
  return [
    escalate(
      "cancellation",
      `The sender cancelled ${match.title}, ${when(match.date, match.time)}. Sunny left it on the calendar; tell Sunny in chat to cancel it.${onThatDay("Also on the calendar that day", others)}`,
      match.eventId,
      null,
    ),
  ];
}

function askWhichCancelled(previous: AppointmentRef, sameDay: CalendarEventFact[]): MailDraft[] {
  return [
    escalate(
      "cancellation",
      `The sender cancelled ${cancelledSlot(previous)}. Sunny found no single matching event and changed nothing.${onThatDay("On the calendar that day", sameDay)}`,
      null,
      null,
    ),
  ];
}

const NEW_UNVERIFIED: Row<{ appointment: CheckedAppointment }> = {
  id: "new-unverified-sender",
  plan: (s, c) =>
    c.facts.sender.authenticated
      ? null
      : [
          escalate(
            "unverified_sender",
            `${described(s.appointment)}. Sunny has not added it because Gmail could not verify the sender. Tell Sunny in chat to add it if the email is genuine.`,
            null,
            s.appointment,
          ),
        ],
};

const RESCHEDULE_UNVERIFIED: Row<{ appointment: CheckedAppointment; match: CalendarEventFact }> = {
  id: "reschedule-unverified-sender",
  plan: ({ appointment, match }, c) =>
    c.facts.sender.authenticated
      ? null
      : [
          escalate(
            "unclear_reschedule",
            `Sunny did not move ${match.title}, ${when(match.date, match.time)}, because Gmail could not verify the sender. The email asks to move it to ${asked(appointment)}. Tell Sunny in chat to move it if the email is genuine.`,
            match.eventId,
            appointment,
          ),
        ],
};

const DECISION_TABLE: { [K in Case]: Row<SituationOf<K>>[] } = {
  ignore: [{ id: "ignore", plan: () => [] }],
  new_linked_elsewhere: [
    NEW_UNVERIFIED,
    {
      id: "new-linked-elsewhere",
      plan: (s) => {
        const has =
          s.seen === null
            ? "no longer has this appointment at that time"
            : `has this appointment on ${when(s.seen.date, s.seen.time)}`;
        return [
          escalate(
            "unclear_appointment",
            `The email gives ${described(s.appointment)}. Sunny's calendar ${has}, so Sunny changed nothing. Tell Sunny in chat which time is right.`,
            s.eventId,
            s.appointment,
          ),
        ];
      },
    },
  ],
  new_changed_before: [
    NEW_UNVERIFIED,
    {
      id: "new-changed-before",
      plan: ({ appointment, earlier }) => {
        const change =
          earlier.now === null
            ? "was taken off"
            : `is now on ${when(earlier.now.date, earlier.now.time)}`;
        return [
          escalate(
            "unclear_appointment",
            `The email gives ${described(appointment)}. ${earlier.title} was on Sunny's calendar at that time and ${change}, so Sunny has not added it again. Tell Sunny in chat if it should be added.`,
            null,
            appointment,
          ),
        ];
      },
    },
  ],
  new_rejected: [
    NEW_UNVERIFIED,
    {
      id: "new-fields-rejected",
      plan: (s) => [
        escalate(
          "unclear_appointment",
          `Sunny did not add this appointment because its date or time did not pass Sunny's checks: ${described(s.appointment)}.`,
          null,
          s.appointment,
        ),
      ],
    },
  ],
  new_on_calendar: [
    NEW_UNVERIFIED,
    {
      id: "new-on-calendar",
      plan: (s, c) => [
        {
          kind: "already_on_calendar",
          eventId: s.eventId,
          appointmentKey: appointmentKey(s.appointment, c.facts.ics),
        },
      ],
    },
  ],
  new_linked_by_another_address: [
    NEW_UNVERIFIED,
    {
      id: "new-linked-by-another-address",
      plan: (s) => [
        escalate(
          "unclear_appointment",
          `The email gives ${described(s.appointment)}. An earlier email from another address at the same mail domain gave this appointment, and it is no longer coming up on Sunny's calendar, so Sunny changed nothing. Tell Sunny in chat if it should be added.`,
          null,
          s.appointment,
        ),
      ],
    },
  ],
  new: [
    NEW_UNVERIFIED,
    {
      id: "new-caregiver-confirms",
      plan: (s) => {
        const confirms = APPOINTMENT_KINDS[s.appointment.kind].caregiverConfirms;
        if (confirms === null) return null;
        return [
          escalate(
            confirms.reason,
            `${described(s.appointment)}. Sunny has not added it because ${confirms.because}. Tell Sunny in chat to add it once you have checked ${confirms.checked}.`,
            null,
            s.appointment,
          ),
        ];
      },
    },
    {
      id: "new-conflict",
      plan: (s) =>
        s.conflict === null
          ? null
          : [
              escalate(
                "conflict",
                `Sunny did not add ${described(s.appointment)}, because it overlaps ${s.conflict.title} at ${formatTime12(s.conflict.time)}.`,
                null,
                s.appointment,
              ),
            ],
    },
    {
      id: "new-daily-limit",
      plan: (s, c) =>
        c.atDailyLimit
          ? [
              escalate(
                "daily_limit",
                `Sunny did not add ${described(s.appointment)}, because ${DAILY_LIMIT}. Tell Sunny in chat to add it.`,
                null,
                s.appointment,
              ),
            ]
          : null,
    },
    {
      id: "new-add",
      plan: (s, c) => [
        {
          kind: "add_event",
          appointment: s.appointment,
          appointmentKey: appointmentKey(s.appointment, c.facts.ics),
          ...placed(c.facts),
        },
        tell(`Sunny added ${described(s.appointment)}, to the calendar.`),
      ],
    },
  ],
  reschedule_no_match: [
    {
      id: "reschedule-no-match",
      plan: (s) => [
        escalate(
          "unclear_reschedule",
          `Sunny did not move any appointment. The email asks to move one to ${asked(s.appointment)}.`,
          null,
          s.appointment,
        ),
      ],
    },
  ],
  reschedule_repeating: [
    {
      id: "reschedule-repeating",
      plan: ({ appointment, match }) => [
        escalate(
          "unclear_reschedule",
          `Sunny did not move ${match.title}, ${when(match.date, match.time)}, because it is one date of a repeating event. The email asks to move it to ${asked(appointment)}. Tell Sunny in chat what to change.`,
          match.eventId,
          appointment,
        ),
      ],
    },
  ],
  reschedule_rejected: [
    RESCHEDULE_UNVERIFIED,
    {
      id: "reschedule-fields-rejected",
      plan: ({ appointment, match }) => [
        escalate(
          "unclear_reschedule",
          `Sunny did not move ${match.title}, ${when(match.date, match.time)}. The email asks to move it to ${asked(appointment)}. Tell Sunny in chat to move it.`,
          match.eventId,
          appointment,
        ),
      ],
    },
  ],
  reschedule: [
    RESCHEDULE_UNVERIFIED,
    {
      id: "reschedule-already-there",
      plan: ({ appointment, match }, c) =>
        match.date === appointment.date && match.time === appointment.time
          ? [
              {
                kind: "already_on_calendar",
                eventId: match.eventId,
                appointmentKey: appointmentKey(appointment, c.facts.ics),
              },
            ]
          : null,
    },
    {
      id: "reschedule-caregiver-confirms",
      plan: ({ appointment, match }) => {
        const confirms = confirmsMove(appointment.kind, match.title);
        if (confirms === null) return null;
        return [
          escalate(
            confirms.reason,
            notMoved(
              match,
              appointment,
              confirms.because,
              ` once you have checked ${confirms.checked}`,
            ),
            match.eventId,
            appointment,
          ),
        ];
      },
    },
    {
      id: "reschedule-daily-limit",
      plan: ({ appointment, match }, c) =>
        c.atDailyLimit
          ? [
              escalate(
                "daily_limit",
                notMoved(match, appointment, DAILY_LIMIT, ""),
                match.eventId,
                appointment,
              ),
            ]
          : null,
    },
    {
      id: "reschedule-move",
      plan: ({ appointment, match }, c) => [
        {
          kind: "reschedule_event",
          eventId: match.eventId,
          appointment,
          appointmentKey: appointmentKey(appointment, c.facts.ics),
          ...placed(c.facts),
        },
        {
          kind: "tell_caregivers",
          line: `Sunny moved ${match.title} from ${when(match.date, match.time)} to ${asked(appointment)}.`,
          push: true,
          title: "Sunny moved an appointment",
        },
      ],
    },
  ],
  cancel_nowhere: [
    {
      id: "cancel-not-on-calendar",
      plan: (s, c) =>
        c.facts.trusted
          ? [
              tell(
                `The sender cancelled ${cancelledSlot(s.previous)}. Sunny's calendar has no upcoming event that day, so Sunny changed nothing.`,
              ),
            ]
          : null,
    },
    { id: "cancel", plan: (s) => askWhichCancelled(s.previous, []) },
  ],
  cancel_match: [
    {
      id: "cancel-remove",
      plan: ({ match, kind }, c) =>
        c.facts.trusted && confirmsMove(kind, match.title) === null
          ? [
              { kind: "cancel_event", eventId: match.eventId },
              {
                kind: "tell_caregivers",
                line: `Sunny took ${match.title}, ${when(match.date, match.time)}, off the calendar, because the sender cancelled it. Tell Sunny in chat to add it back if that is wrong.`,
                push: true,
                title: "Sunny took an appointment off the calendar",
              },
            ]
          : null,
    },
    { id: "cancel", plan: ({ match }) => askToCancel(match, []) },
  ],
  cancel_unclear: [
    {
      id: "cancel",
      plan: ({ previous, match, sameDay }) =>
        match === null ? askWhichCancelled(previous, sameDay) : askToCancel(match, sameDay),
    },
  ],
  senior_info: [
    { id: "senior-info-stale", plan: (_, c) => (c.stale ? [] : null) },
    {
      id: "senior-info-unverified-sender",
      plan: (_, c) =>
        c.facts.sender.authenticated
          ? null
          : [
              tell(
                "Sunny did not tell the senior about this email because Gmail could not verify the sender.",
              ),
            ],
    },
    {
      id: "senior-info-daily-limit",
      plan: (s, c) =>
        c.atNoteLimit
          ? [
              tell(
                `Sunny held back this note for the senior because the daily limit of ${MAX_NOTES_PER_DAY} notes was reached: ${SENIOR_SENTENCES[s.topic]}`,
              ),
            ]
          : null,
    },
    {
      id: "senior-info-note",
      plan: (s, c) => [
        {
          kind: "senior_note",
          text: SENIOR_SENTENCES[s.topic],
          expiresAt: noteExpiry(c.facts.receivedAt, c.facts.timezone),
        },
      ],
    },
  ],
  needs_decision: [
    {
      id: "needs-decision",
      plan: (s, c) => [escalate(s.reason, needsDecisionLine(s, c), null, c.mentioned)],
    },
  ],
  suspicious: [
    {
      id: "suspicious",
      plan: (s, c) => [
        escalate(
          s.suspicion,
          "Sunny thinks this email may be a scam and did not tell the senior about it.",
          null,
          c.mentioned,
        ),
      ],
    },
  ],
};

interface Drafted {
  rule: string;
  drafts: MailDraft[];
}

function planFor<K extends Case>(situation: SituationOf<K>, context: Context): Drafted {
  const rows: Row<SituationOf<K>>[] = DECISION_TABLE[situation.case];
  const matched = firstMatch(rows, (row) => row.plan(situation, context));
  if (matched === null) {
    throw new Error(`The mail decision table has no matching row for ${situation.case}`);
  }
  return { rule: matched.rule, drafts: matched.result };
}

function withDecision(
  drafts: MailDraft[],
  decision: AppointmentDecision | null,
  trusted: boolean,
): MailDraft[] {
  if (decision === null) return drafts;
  const also = ALSO_NEEDS[decision];
  const onlyTells = trusted && decision === "reply_needed";
  return drafts.flatMap((draft): MailDraft[] => {
    switch (draft.kind) {
      case "escalate":
        return [{ ...draft, line: `${draft.line} ${also}` }];
      case "tell_caregivers": {
        const line = `${draft.line} ${also}`;
        return [onlyTells ? { ...draft, line } : escalate(decision, line, null, null)];
      }
      case "already_on_calendar": {
        const line = `The appointment is already on the calendar. ${also}`;
        return [draft, onlyTells ? tell(line) : escalate(decision, line, draft.eventId, null)];
      }
      default:
        return [draft];
    }
  });
}

function withoutPush(draft: MailDraft): MailDraft {
  switch (draft.kind) {
    case "escalate":
      return { ...draft, push: false };
    case "tell_caregivers":
      return tell(draft.line);
    default:
      return draft;
  }
}

function rendered(draft: MailDraft, ics: IcsEvent | null, summary: string): MailEffect {
  switch (draft.kind) {
    case "escalate":
    case "tell_caregivers":
      return { ...draft, ...caregiverMessage(ics, draft.line, summary) };
    default:
      return draft;
  }
}

function mentionedIn(reading: AppointmentReading | null): Proposed | null {
  const when = reading?.when ?? null;
  return reading === null || when === null || when.time === null
    ? null
    : { kind: reading.kind, date: when.date, time: when.time };
}

export function planWithRule(
  triaged: Pick<Triaged, "verdict" | "summary" | "reading">,
  facts: PolicyFacts,
): Plan {
  const { summary } = triaged;
  const verdict = withLength(triaged.verdict, facts.details);
  const context: Context = {
    facts,
    reading: triaged.reading,
    mentioned: mentionedIn(triaged.reading),
    stale: isStale(facts),
    atDailyLimit: !facts.trusted && facts.calendarChangesToday >= MAX_CALENDAR_CHANGES_PER_DAY,
    atNoteLimit: facts.seniorNotesToday >= MAX_NOTES_PER_DAY,
  };
  const { rule, drafts } = planFor(situationOf(verdict, facts), context);
  const decided = withDecision(
    drafts,
    verdict.kind === "appointment" ? verdict.decision : null,
    facts.trusted,
  );
  const pushed = context.stale ? decided.map(withoutPush) : decided;
  const effects = pushed.map((draft) => rendered(draft, facts.ics, summary));
  return {
    rule,
    effects,
    countsTowardDailyLimit:
      !facts.trusted && effects.some(({ kind }) => CALENDAR_CHANGES.includes(kind)),
  };
}
