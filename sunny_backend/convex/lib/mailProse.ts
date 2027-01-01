import { appointmentTitle } from "./mailTypes";
import type {
  Appointment,
  CaregiverMessage,
  DisplayHeader,
  IcsEvent,
  PolicyFacts,
} from "./mailTypes";
import { domainOf } from "./mailParse";
import { ellipsize, oneLine } from "./text";
import { dateLabel, formatTime12, localDate, localTime, weekdayName } from "./time";

const MAX_SHOWN_SUBJECT = 120;
const MAX_CAREGIVER_BODY = 600;
const MAX_SCRUBBED = 4 * MAX_CAREGIVER_BODY;
const LINK_REMOVED = "[link removed]";
const NUMBER_REMOVED = "[number removed]";

const LINK =
  /(?:https?:\/\/|www\.)\S+|(?<![a-z0-9-]|[a-z0-9-]\.)[a-z0-9-]+(?:\.[a-z0-9-]+)+\/\S*/gi;

export function hasLink(text: string): boolean {
  return text.search(LINK) !== -1;
}

function scrub(text: string): string {
  return oneLine(text.slice(0, MAX_SCRUBBED))
    .replace(LINK, LINK_REMOVED)
    .replace(/\d(?:[\s().-]*\d){6,}/g, NUMBER_REMOVED);
}

export function when(date: string, time: string): string {
  return `${weekdayName(date)}, ${dateLabel(date)} at ${formatTime12(time)}`;
}

type MailHeaderFacts = Pick<PolicyFacts, "sender" | "subject" | "receivedAt" | "timezone">;

export function displayName(senderName: string): string | null {
  const name = scrub(senderName);
  return name === "" ? null : name;
}

const SHOWN_DOMAIN = /^[a-z0-9.-]{1,253}$/;
const SHOWN_LOCAL_PART = /^[a-z0-9._+-]{1,64}$/i;

export function shownDomain(address: string): string {
  const domain = domainOf(address);
  return SHOWN_DOMAIN.test(domain) ? domain : "unknown";
}

export function shownAddress(address: string): string {
  const domain = shownDomain(address);
  const local = address.slice(0, address.lastIndexOf("@"));
  return domain !== "unknown" && SHOWN_LOCAL_PART.test(local) ? `${local}@${domain}` : domain;
}

export function displayHeader(facts: MailHeaderFacts): DisplayHeader {
  return {
    senderName: displayName(facts.sender.name),
    senderAddress: facts.sender.address,
    senderVerified: facts.sender.authenticated,
    subject: ellipsize(scrub(facts.subject), MAX_SHOWN_SUBJECT),
    receivedDate: localDate(facts.receivedAt, facts.timezone),
    receivedTime: localTime(facts.receivedAt, facts.timezone),
  };
}

export function caregiverText(lines: string[]): string {
  const body = lines.map(scrub).filter((line) => line !== "");
  return ellipsize(body.join("\n"), MAX_CAREGIVER_BODY);
}

export function caregiverMessage(
  ics: IcsEvent | null,
  line: string,
  summary: string,
): CaregiverMessage {
  const place = ics?.location ?? null;
  const placeLine = place === null ? [] : [`Place in the invitation: ${place}`];
  return {
    body: caregiverText([line, ...placeLine, summary]),
    notice: scrub(line),
    summary: caregiverText([summary]),
  };
}

export function described(appointment: Pick<Appointment, "kind" | "date" | "time">): string {
  return `${appointmentTitle(appointment.kind, appointment.time)}, ${when(appointment.date, appointment.time)}`;
}
