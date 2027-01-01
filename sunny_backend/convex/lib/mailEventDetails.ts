import { calendarDataFor, eventDetails } from "./calendarLinks";
import { MAX_EVENT_PLACE } from "./eventLimits";
import { isPlausibleLength, sameSlot } from "./mailAppointments";
import { hasLink } from "./mailProse";
import type { AppointmentDetails, EventDetails, MailVerdict, ParsedEmail } from "./mailTypes";
import { phoneKeysIn } from "./numbersSaid";
import { clip, oneLine } from "./text";

const MAX_CHECKED_PLACE = 4 * MAX_EVENT_PLACE;

export function cleanPlace(text: string): string | null {
  if (text.length > MAX_CHECKED_PLACE) return null;
  const place = clip(oneLine(text), MAX_EVENT_PLACE);
  return place === "" || hasLink(text) || phoneKeysIn([text]).length > 0 ? null : place;
}

function usable(details: EventDetails | null): AppointmentDetails {
  const { place = null, durationMinutes = null } = details ?? {};
  return {
    place: place === null ? null : cleanPlace(place),
    durationMinutes:
      durationMinutes !== null && isPlausibleLength(durationMinutes) ? durationMinutes : null,
  };
}

export async function appointmentDetails(
  { ics, calendarLinks }: Pick<ParsedEmail, "ics" | "calendarLinks">,
  verdict: MailVerdict,
  timezone: string,
): Promise<AppointmentDetails | null> {
  if (verdict.kind !== "appointment" || verdict.change === "cancel") return null;
  const slot = verdict.appointment;
  const invited = ics === null ? null : eventDetails(ics);
  const attached = usable(invited !== null && sameSlot(invited, slot) ? invited : null);
  if (attached.place !== null && attached.durationMinutes !== null) return attached;
  const linked = usable(await calendarDataFor(calendarLinks, slot, timezone));
  return {
    place: attached.place ?? linked.place,
    durationMinutes: attached.durationMinutes ?? linked.durationMinutes,
  };
}
