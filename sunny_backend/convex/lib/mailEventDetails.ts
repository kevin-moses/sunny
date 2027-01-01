import { MAX_EVENT_PLACE } from "./eventLimits";
import { isPlausibleLength } from "./mailAppointments";
import { hasLink } from "./mailProse";
import type { Appointment, EventDetails, MailVerdict, PolicyFacts } from "./mailTypes";
import { phoneKeysIn } from "./numbersSaid";
import { clip, oneLine } from "./text";

type DetailFacts = Pick<PolicyFacts, "trusted" | "ics" | "calendarData">;

export function cleanPlace(text: string): string | null {
  const place = clip(oneLine(text), MAX_EVENT_PLACE);
  return place === "" || hasLink(text) || phoneKeysIn([text]).length > 0 ? null : place;
}

function detailsFor(appointment: Appointment, facts: DetailFacts): EventDetails[] {
  if (!facts.trusted) return [];
  const { ics, calendarData } = facts;
  const invited =
    ics === null || ics.start === null
      ? null
      : { ...ics.start, durationMinutes: ics.durationMinutes, place: ics.location };
  return [invited, calendarData]
    .filter((details) => details !== null)
    .filter(({ date, time }) => date === appointment.date && time === appointment.time);
}

export function placeFor(appointment: Appointment, facts: DetailFacts): string | null {
  for (const { place } of detailsFor(appointment, facts)) {
    const cleaned = place === null ? null : cleanPlace(place);
    if (cleaned !== null) return cleaned;
  }
  return null;
}

export function withLength(verdict: MailVerdict, facts: DetailFacts): MailVerdict {
  if (verdict.kind !== "appointment" || verdict.change === "cancel") return verdict;
  const { appointment } = verdict;
  if (appointment.durationMinutes !== null) return verdict;
  const durationMinutes =
    detailsFor(appointment, facts)
      .map((details) => details.durationMinutes)
      .find((length) => length !== null && isPlausibleLength(length)) ?? null;
  return { ...verdict, appointment: { ...appointment, durationMinutes } };
}
