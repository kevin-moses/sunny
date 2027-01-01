import type { Slot } from "./mailDates";
import type { AppointmentReading, Clock } from "./mailTypes";
import { localDate, zonedInstant } from "./time";

function isOver({ date, time }: Slot, { now, timezone }: Clock): boolean {
  return time === null ? date < localDate(now, timezone) : zonedInstant(date, time, timezone) < now;
}

export function isPast({ change, when, previous }: AppointmentReading, clock: Clock): boolean {
  const main = change === "cancel" ? previous : when;
  return (
    main !== null &&
    [when, previous].filter((slot) => slot !== null).every((slot) => isOver(slot, clock))
  );
}
