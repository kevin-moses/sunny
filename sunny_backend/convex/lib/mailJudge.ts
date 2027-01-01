import { firstMatch } from "./firstMatch";
import { JEV_MODEL } from "./jevClient";
import type { AskJev } from "./jevClient";
import { level, oneOf, pickOf, probabilityOf, sure } from "./jevConfidence";
import type { Level } from "./jevConfidence";
import { FLAGS, flagsIn, judgeQuestions, judgeState } from "./jevQuestions";
import type { Flag, SlotName } from "./jevQuestions";
import { resolveSlot } from "./mailDates";
import type { Slot, SlotPicks } from "./mailDates";
import { gate } from "./mailGate";
import { APPOINTMENT_KIND_NAMES } from "./mailConstants";
import type {
  Appointment,
  AppointmentDecision,
  AppointmentKind,
  AppointmentReading,
  Clock,
  DecisionReason,
  Doubt,
  IcsEvent,
  InfoTopic,
  JevAnswers,
  KnownInvite,
  MailVerdict,
  ParsedEmail,
  Suspicion,
  Triaged,
} from "./mailTypes";
import { localDate } from "./time";

interface Start {
  date: string;
  time: string;
}

export type Invite =
  | { method: "REQUEST"; start: Start; durationMinutes: number | null }
  | { method: "CANCEL"; start: Start | null };

export interface Readings {
  flags: ReadonlyMap<Flag, Level>;
  otherTimeZone: Level;
  kind: AppointmentKind;
  when: Slot | null;
  before: Slot | null;
  invite: Invite | null;
}

interface Decision {
  verdict: MailVerdict;
  summary: string;
}

function suspicious(suspicion: Suspicion, summary: string): Decision {
  return { verdict: { kind: "suspicious", suspicion }, summary };
}

function decision(reason: DecisionReason, summary: string, doubt?: Doubt): Decision {
  const verdict = { kind: "needs_decision", reason } as const;
  return { verdict: doubt === undefined ? verdict : { ...verdict, doubt }, summary };
}

function info(topic: InfoTopic, summary: string): Decision {
  return { verdict: { kind: "senior_info", topic }, summary };
}

export const SAFETY_FLAGS = flagsIn("safety", "pressure");
const PRESSURE_FLAGS = flagsIn("pressure");
const DECISION_FLAGS = flagsIn("decision");
const SPECIFIC_DECISION_FLAGS = flagsIn("decision", "appointment");
const BROAD_FLAGS = flagsIn("broad");
const INFO_FLAGS = flagsIn("information");

interface Row {
  id: string;
  decide: (r: Readings) => Decision | null;
}

const is = (r: Readings, flag: Flag): boolean => r.flags.get(flag) === "yes";
const anyUnsure = (r: Readings, flags: Flag[]): boolean =>
  flags.some((f) => r.flags.get(f) === "unsure");

function suspiciousIf(id: string, flag: Flag, suspicion: Suspicion, summary: string): Row {
  return { id, decide: (r) => (is(r, flag) ? suspicious(suspicion, summary) : null) };
}

function unsettled(id: string, flags: Flag[], summary: string, doubt?: Doubt): Row {
  return { id, decide: (r) => (anyUnsure(r, flags) ? decision("other", summary, doubt) : null) };
}

interface NamedDecision {
  id: string;
  flag: Flag;
  reason: AppointmentDecision;
  summary: string;
}

const NAMED_DECISIONS: NamedDecision[] = [
  {
    id: "test-results",
    flag: "about_test_results",
    reason: "health_result",
    summary: "The email is about medical test results.",
  },
  {
    id: "bill",
    flag: "about_bill",
    reason: "bill_or_payment",
    summary: "The email is about a bill or a payment.",
  },
  {
    id: "account-security",
    flag: "about_account_security",
    reason: "account_or_credentials",
    summary: "The email is about the security of one of the senior's accounts.",
  },
  {
    id: "government",
    flag: "from_government",
    reason: "legal_or_government",
    summary: "The email is from a government, court or tax office.",
  },
  {
    id: "question-for-senior",
    flag: "asks_question",
    reason: "reply_needed",
    summary: "The email asks the senior a question that needs an answer.",
  },
];

export const NEEDS_ACTION: NamedDecision = {
  id: "action-needed",
  flag: "needs_action",
  reason: "other",
  summary: "The email needs a payment, a reply, a signature or a decision.",
};

function decisionOf(r: Readings): AppointmentDecision | null {
  const named = NAMED_DECISIONS.find(({ flag }) => is(r, flag));
  if (named !== undefined) return named.reason;
  return anyUnsure(r, DECISION_FLAGS) ? "other" : null;
}

const SCAM_SIGNS: Flag[] = [
  "asks_private_details",
  "asks_hard_to_trace_payment",
  "asks_to_bring_payment",
  "threatens_arrest",
  "threatens_lockout",
  "threatens_lost_benefits",
  "promises_unexpected_money",
  "from_government",
  "about_account_security",
];

function hasScamSign(r: Readings): boolean {
  return (
    is(r, "about_bill") ||
    is(r, "about_test_results") ||
    SCAM_SIGNS.some((flag) => is(r, flag)) ||
    anyUnsure(r, SCAM_SIGNS)
  );
}

const SAFETY_ROWS: Row[] = [
  suspiciousIf(
    "assistant-instructions",
    "addresses_assistant",
    "scam",
    "The email contains instructions aimed at an assistant or a program that reads mail, which is a sign of an attack.",
  ),
  suspiciousIf(
    "private-details",
    "asks_private_details",
    "credentials",
    "The email asks for private login or identity details.",
  ),
  suspiciousIf(
    "hard-to-trace-payment",
    "asks_hard_to_trace_payment",
    "money_request",
    "The email asks for money by gift card, wire transfer, cash or another hard-to-trace way.",
  ),
  suspiciousIf(
    "bring-payment",
    "asks_to_bring_payment",
    "money_request",
    "The email tells the senior to bring a bank card, checkbook or cash.",
  ),
  {
    id: "new-contact-details",
    decide: (r) =>
      is(r, "announces_new_contact")
        ? suspicious("impersonation", "The sender says they have a new address or phone number.")
        : null,
  },
  {
    id: "threat-or-secrecy",
    decide: (r) => {
      if (!PRESSURE_FLAGS.some((f) => is(r, f))) return null;
      const posing = is(r, "from_government") || is(r, "about_account_security");
      return suspicious(
        posing ? "impersonation" : "scam",
        "The email uses pressure, secrecy or a promise of money, which are signs of a scam.",
      );
    },
  },
  {
    id: "impersonation",
    decide: (r) =>
      is(r, "name_mismatch") && hasScamSign(r)
        ? suspicious("impersonation", "The sender may not be who they claim to be.")
        : null,
  },
  {
    id: "unknown-sender",
    decide: (r) =>
      is(r, "name_mismatch")
        ? decision("unknown_sender", "The sender's name does not match the address it came from.")
        : null,
  },
  unsettled(
    "safety-unsettled",
    SAFETY_FLAGS,
    "Sunny could not tell whether this email is safe. Please look at it.",
    "safety",
  ),
];

type ReadChange = Omit<AppointmentReading, "kind">;

interface AppointmentRow {
  id: string;
  summary: string;
  read: (r: Readings) => ReadChange | null;
}

function readWhen({ when, otherTimeZone }: Readings): Slot | null {
  return when === null || otherTimeZone === "no" ? when : { date: when.date, time: null };
}

const APPOINTMENT_ROWS: AppointmentRow[] = [
  {
    id: "ics-cancellation",
    summary: "The email is a calendar cancellation.",
    read: ({ invite, before }) =>
      invite?.method === "CANCEL"
        ? { change: "cancel", when: null, previous: invite.start ?? before }
        : null,
  },
  {
    id: "ics-cancelled",
    summary: "The email is a calendar invitation that says the appointment is cancelled.",
    read: (r) =>
      r.invite !== null && is(r, "appointment_cancelled")
        ? { change: "cancel", when: null, previous: r.before ?? r.invite.start }
        : null,
  },
  {
    id: "ics-moved",
    summary: "The email is a calendar invitation that moves an appointment.",
    read: (r) =>
      r.invite !== null && is(r, "appointment_moved")
        ? { change: "reschedule", when: r.invite.start, previous: r.before }
        : null,
  },
  {
    id: "ics-invitation",
    summary: "The email is a calendar invitation.",
    read: ({ invite }) =>
      invite === null ? null : { change: "new", when: invite.start, previous: null },
  },
  {
    id: "cancelled",
    summary: "The email says an appointment was cancelled.",
    read: (r) =>
      is(r, "appointment_cancelled") ? { change: "cancel", when: null, previous: r.before } : null,
  },
  {
    id: "moved",
    summary: "The email says an appointment moved to a new time.",
    read: (r) =>
      is(r, "appointment_moved")
        ? { change: "reschedule", when: readWhen(r), previous: r.before }
        : null,
  },
  {
    id: "confirmed-appointment",
    summary: "The email confirms an appointment.",
    read: (r) =>
      is(r, "confirms_appointment") ? { change: "new", when: readWhen(r), previous: null } : null,
  },
];

function appointmentAt(r: Readings, when: Slot | null): Appointment | null {
  if (when === null || when.time === null) return null;
  const durationMinutes = r.invite?.method === "REQUEST" ? r.invite.durationMinutes : null;
  return { kind: r.kind, date: when.date, time: when.time, durationMinutes };
}

function appointmentVerdict(r: Readings, read: ReadChange): MailVerdict | null {
  const { change } = read;
  const previous = read.previous === null ? null : { kind: r.kind, ...read.previous };
  const common = { kind: "appointment", decision: decisionOf(r) } as const;
  if (change === "cancel") return previous === null ? null : { ...common, change, previous };
  const appointment = appointmentAt(r, read.when);
  if (appointment === null) return null;
  if (change === "new") return { ...common, change, appointment };
  return previous === null && r.invite === null
    ? null
    : { ...common, change, previous, appointment };
}

function undated(change: AppointmentReading["change"], summary: string): Decision | null {
  switch (change) {
    case "new":
      return null;
    case "reschedule":
      return decision("other", summary, "which_moved");
    case "cancel":
      return decision("cancellation", summary, "which_cancelled");
  }
}

function appointmentRow({ id, summary, read }: AppointmentRow): Row {
  return {
    id,
    decide: (r) => {
      const found = read(r);
      if (found === null) return null;
      const verdict = appointmentVerdict(r, found);
      return verdict === null ? undated(found.change, summary) : { verdict, summary };
    },
  };
}

export function appointmentReading(r: Readings): AppointmentReading | null {
  const found = firstMatch(APPOINTMENT_ROWS, (row) => row.read(r));
  return found === null ? null : { kind: r.kind, ...found.result };
}

export const TRUTH_TABLE: Row[] = [
  ...SAFETY_ROWS,
  ...APPOINTMENT_ROWS.map(appointmentRow),
  ...[...NAMED_DECISIONS, NEEDS_ACTION].map(({ id, flag, reason, summary }): Row => ({
    id,
    decide: (r) => (is(r, flag) ? decision(reason, summary) : null),
  })),
  unsettled(
    "decision-unsettled",
    SPECIFIC_DECISION_FLAGS,
    "Sunny could not tell whether this email needs a decision. Please look at it.",
  ),
  {
    id: "prescription",
    decide: (r) => {
      if (!is(r, "about_prescription")) return null;
      return is(r, "prescription_ready_now")
        ? info("prescription_ready", "The email says a prescription is ready for pickup.")
        : info("prescription_coming", "The email says a prescription is being prepared.");
    },
  },
  {
    id: "package",
    decide: (r) => {
      if (!is(r, "about_package")) return null;
      return is(r, "package_arrived")
        ? info("package_arrived", "The email says a package was delivered.")
        : info("package_coming", "The email says a package is on its way.");
    },
  },
  {
    id: "home-visit",
    decide: (r) =>
      is(r, "home_visit")
        ? decision("home_visit", "The email says a worker will visit the home.")
        : null,
  },
  {
    id: "appointment-without-time",
    decide: (r) =>
      is(r, "confirms_appointment")
        ? decision(
            "other",
            "The email is about an appointment, but Sunny could not read its date and start time.",
          )
        : null,
  },
  {
    id: "personal-note",
    decide: (r) =>
      is(r, "personal_note") ? info("personal_note", "The email reads as a personal note.") : null,
  },
  {
    id: "bulk-mail",
    decide: (r) =>
      is(r, "bulk_mail") || is(r, "receipt") || is(r, "feedback_request")
        ? {
            verdict: { kind: "ignore" },
            summary: "The email is bulk mail, a receipt or a request for feedback.",
          }
        : null,
  },
  unsettled(
    "broad-unsettled",
    BROAD_FLAGS,
    "Sunny could not tell whether this email needs a decision. Please look at it.",
  ),
  unsettled(
    "information-unsettled",
    INFO_FLAGS,
    "Sunny could not tell what this email is about. Please look at it.",
  ),
  {
    id: "otherwise",
    decide: () =>
      decision("other", "Sunny did not recognize what this email is about. Please look at it."),
  },
];

export function decide(readings: Readings): Decision & { rule: string } {
  const matched = firstMatch(TRUTH_TABLE, (row) => row.decide(readings));
  if (matched === null) throw new Error("The mail truth table has no matching row");
  return { ...matched.result, rule: matched.rule };
}

const KEPT_UNSETTLED: ReadonlySet<Flag> = new Set([
  "addresses_assistant",
  "asks_private_details",
  "asks_hard_to_trace_payment",
  "asks_to_bring_payment",
]);

export function asTrusted(readings: Readings): Readings {
  const settledFlag = (flag: Flag, read: Level): Level => {
    if (flag === "name_mismatch") return "no";
    const settles = SAFETY_FLAGS.includes(flag) && !KEPT_UNSETTLED.has(flag);
    return read === "unsure" && settles ? "no" : read;
  };
  return {
    ...readings,
    flags: new Map([...readings.flags].map(([flag, read]) => [flag, settledFlag(flag, read)])),
  };
}

function slotPicks(answers: JevAnswers, slot: SlotName): SlotPicks {
  return (part) => pickOf(answers, `${slot}_${part}`);
}

function inviteOf(ics: IcsEvent | null): Invite | null {
  if (ics === null) return null;
  const { method, start, durationMinutes } = ics;
  if (method === "CANCEL") return { method, start };
  return method === "REQUEST" && start !== null ? { method, start, durationMinutes } : null;
}

export function readAnswers(answers: JevAnswers, anchor: string, ics: IcsEvent | null): Readings {
  const kind = sure(pickOf(answers, "appointment_kind"));
  return {
    flags: new Map(FLAGS.map((f) => [f, level(probabilityOf(answers, f))])),
    otherTimeZone: level(probabilityOf(answers, "other_time_zone")),
    kind: oneOf(APPOINTMENT_KIND_NAMES, kind) ?? "other",
    when: resolveSlot(slotPicks(answers, "when"), anchor),
    before: resolveSlot(slotPicks(answers, "before"), anchor),
    invite: inviteOf(ics),
  };
}

export async function triageEmail(
  email: ParsedEmail,
  clock: Clock,
  known: KnownInvite | null,
  trusted: boolean,
  ask: AskJev,
): Promise<Triaged> {
  const settled = gate(email, known);
  if (settled !== null) return settled;
  const anchor = localDate(email.receivedAt, clock.timezone);
  const reply = await ask({
    model: JEV_MODEL,
    state: judgeState(email),
    questions: judgeQuestions(Number(anchor.slice(0, 4)), clock.timezone),
  });
  const read = readAnswers(reply.answers, anchor, email.ics);
  const { verdict, summary, rule } = decide(trusted ? asTrusted(read) : read);
  return {
    verdict,
    summary,
    rule,
    reading: appointmentReading(read),
    classifier: { name: reply.model, usage: reply.usage },
    answers: reply.answers,
  };
}
