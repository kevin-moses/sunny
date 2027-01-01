import { calendarDataFor } from "./calendarLinks";
import { MAX_EVENT_PLACE } from "./eventLimits";
import { isPlausibleLength } from "./mailAppointments";
import { hasLink } from "./mailProse";
import type {
  Appointment,
  AppointmentDetails,
  EventDetails,
  IcsEvent,
  MailVerdict,
  ParsedEmail,
} from "./mailTypes";
import { phoneKeysIn } from "./numbersSaid";
import { clip, oneLine } from "./text";

export function cleanPlace(text: string): string | null {
  const place = clip(oneLine(text), MAX_EVENT_PLACE);
  return place === "" || hasLink(text) || phoneKeysIn([text]).length > 0 ? null : place;
}

function invited(ics: IcsEvent | null, { date, time }: Appointment): EventDetails | null {
  if (ics === null || ics.start?.date !== date || ics.start.time !== time) return null;
  return { date, time, durationMinutes: ics.durationMinutes, place: ics.location };
}

function firstUsable<T>(values: (T | null)[], use: (value: T) => T | null): T | null {
  for (const value of values) {
    const usable = value === null ? null : use(value);
    if (usable !== null) return usable;
  }
  return null;
}

export async function appointmentDetails(
  { ics, calendarLinks }: Pick<ParsedEmail, "ics" | "calendarLinks">,
  verdict: MailVerdict,
  timezone: string,
): Promise<AppointmentDetails | null> {
  if (verdict.kind !== "appointment" || verdict.change === "cancel") return null;
  const linked = await calendarDataFor(calendarLinks, verdict, timezone);
  const sources = [invited(ics, verdict.appointment), linked].filter((found) => found !== null);
  return {
    place: firstUsable(
      sources.map(({ place }) => place),
      cleanPlace,
    ),
    durationMinutes: firstUsable(
      sources.map(({ durationMinutes }) => durationMinutes),
      (length) => (isPlausibleLength(length) ? length : null),
    ),
  };
}
