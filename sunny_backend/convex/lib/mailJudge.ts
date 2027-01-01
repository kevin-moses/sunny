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
  AppointmentDecision,
  AppointmentKind,
  AppointmentRef,
  Clock,
  DecisionReason,
  IcsEvent,
  InfoTopic,
  JevAnswers,
  KnownInvite,
  MailVerdict,
  ParsedEmail,
  Proposed,
  Suspicion,
  Triaged,
} from "./mailTypes";
import { localDate } from "./time";

export interface Invite {
  method: "REQUEST" | "CANCEL";
  start: { date: string; time: string };
  durationMinutes: number | null;
}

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

function decision(reason: DecisionReason, summary: string): Decision {
  return { verdict: { kind: "needs_decision", reason }, summary };
}

function info(topic: InfoTopic, summary: string): Decision {
  return { verdict: { kind: "senior_info", topic }, summary };
}

function timed(r: Readings): { date: string; time: string } | null {
  const slot = r.when;
  if (slot === null || slot.time === null || r.otherTimeZone !== "no") return null;
  return { date: slot.date, time: slot.time };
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

function unsettled(id: string, flags: Flag[], summary: string): Row {
  return { id, decide: (r) => (anyUnsure(r, flags) ? decision("other", summary) : null) };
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

function cancelled(r: Readings, previous: AppointmentRef, summary: string): Decision {
  return {
    verdict: { kind: "appointment", change: "cancel", previous, decision: decisionOf(r) },
    summary,
  };
}

function claimsAnInstitution(r: Readings): boolean {
  return (
    is(r, "from_government") ||
    is(r, "about_bill") ||
    is(r, "about_test_results") ||
    r.flags.get("about_account_security") !== "no"
  );
}

export const SAFETY_UNSETTLED = "safety-unsettled";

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
      is(r, "name_mismatch") && claimsAnInstitution(r)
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
    SAFETY_UNSETTLED,
    SAFETY_FLAGS,
    "Sunny could not tell whether this email is safe. Please look at it.",
  ),
];

const APPOINTMENT_ROWS: Row[] = [
  {
    id: "ics-cancellation",
    decide: (r) => {
      const invite = r.invite;
      if (invite?.method !== "CANCEL") return null;
      return cancelled(
        r,
        { kind: r.kind, ...invite.start },
        "The email is a calendar cancellation.",
      );
    },
  },
  {
    id: "ics-cancelled",
    decide: (r) => {
      const invite = r.invite;
      if (invite === null || !is(r, "appointment_cancelled")) return null;
      return cancelled(
        r,
        { kind: r.kind, ...(r.before ?? invite.start) },
        "The email is a calendar invitation that says the appointment is cancelled.",
      );
    },
  },
  {
    id: "ics-moved",
    decide: (r) => {
      const invite = r.invite;
      if (invite === null || !is(r, "appointment_moved")) return null;
      return {
        verdict: {
          kind: "appointment",
          change: "reschedule",
          previous: r.before === null ? null : { kind: r.kind, ...r.before },
          appointment: { kind: r.kind, ...invite.start, durationMinutes: invite.durationMinutes },
          decision: decisionOf(r),
        },
        summary: "The email is a calendar invitation that moves an appointment.",
      };
    },
  },
  {
    id: "ics-invitation",
    decide: (r) => {
      const invite = r.invite;
      if (invite === null) return null;
      return {
        verdict: {
          kind: "appointment",
          change: "new",
          appointment: { kind: r.kind, ...invite.start, durationMinutes: invite.durationMinutes },
          decision: decisionOf(r),
        },
        summary: "The email is a calendar invitation.",
      };
    },
  },
  {
    id: "cancelled",
    decide: (r) => {
      if (!is(r, "appointment_cancelled")) return null;
      return r.before === null
        ? decision(
            "cancellation",
            "The email says an appointment was cancelled, but Sunny could not read which one.",
          )
        : cancelled(
            r,
            { kind: r.kind, ...r.before },
            "The email says an appointment was cancelled.",
          );
    },
  },
  {
    id: "moved",
    decide: (r) => {
      if (!is(r, "appointment_moved")) return null;
      const slot = timed(r);
      return r.before === null || slot === null
        ? decision(
            "other",
            "The email says an appointment moved, but Sunny could not read the old and new times.",
          )
        : {
            verdict: {
              kind: "appointment",
              change: "reschedule",
              previous: { kind: r.kind, ...r.before },
              appointment: { kind: r.kind, ...slot, durationMinutes: null },
              decision: decisionOf(r),
            },
            summary: "The email says an appointment moved to a new time.",
          };
    },
  },
  {
    id: "confirmed-appointment",
    decide: (r) => {
      const slot = timed(r);
      return is(r, "confirms_appointment") && slot !== null
        ? {
            verdict: {
              kind: "appointment",
              change: "new",
              appointment: { kind: r.kind, ...slot, durationMinutes: null },
              decision: decisionOf(r),
            },
            summary: "The email confirms an appointment.",
          }
        : null;
    },
  },
];

export const TRUTH_TABLE: Row[] = [
  ...SAFETY_ROWS,
  ...APPOINTMENT_ROWS,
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

export type AppointmentVerdict = Extract<MailVerdict, { kind: "appointment" }>;

export function appointmentRead(readings: Readings): AppointmentVerdict | null {
  const verdict = firstMatch(APPOINTMENT_ROWS, (row) => row.decide(readings))?.result.verdict;
  return verdict?.kind === "appointment" ? verdict : null;
}

export function proposedBy(read: AppointmentVerdict | null): Proposed | null {
  if (read === null || read.change === "cancel") return null;
  const { kind, date, time } = read.appointment;
  return { kind, date, time };
}

export function asTrusted(readings: Readings): Readings {
  const settledFlag = (flag: Flag, read: Level): Level =>
    flag === "name_mismatch" || (read === "unsure" && SAFETY_FLAGS.includes(flag)) ? "no" : read;
  return {
    ...readings,
    flags: new Map([...readings.flags].map(([flag, read]) => [flag, settledFlag(flag, read)])),
  };
}

function slotPicks(answers: JevAnswers, slot: SlotName): SlotPicks {
  return (part) => pickOf(answers, `${slot}_${part}`);
}

function inviteOf(ics: IcsEvent | null): Invite | null {
  if (ics === null || ics.start === null) return null;
  if (ics.method !== "REQUEST" && ics.method !== "CANCEL") return null;
  return { method: ics.method, start: ics.start, durationMinutes: ics.durationMinutes };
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
    mentioned: proposedBy(appointmentRead(read)),
    classifier: { name: reply.model, usage: reply.usage },
    answers: reply.answers,
  };
}
