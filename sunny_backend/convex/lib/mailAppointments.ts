import { sharesWords } from "./eventTitles";
import { appointmentTitle } from "./mailTypes";
import type { Appointment, AppointmentRef, CalendarEventFact, Clock } from "./mailTypes";
import { MINUTE_MS, daysBetween, isLocalDate, isLocalTime, localDate, zonedInstant } from "./time";

const MAX_DAYS_AHEAD = 400;
const MIN_DURATION_MINUTES = 5;
const MAX_DURATION_MINUTES = 480;
const ASSUMED_DURATION_MINUTES = 30;

declare const DATE_AND_TIME_SHAPED: unique symbol;

export type CheckedAppointment = Appointment & { readonly [DATE_AND_TIME_SHAPED]: true };

export function checked(appointment: Appointment): CheckedAppointment {
  const { date, time } = appointment;
  if (!isLocalDate(date) || !isLocalTime(time)) {
    throw new Error(
      `The verdict gives an appointment at ${date} ${time}, which is not a date and a time`,
    );
  }
  return appointment as CheckedAppointment;
}

interface TimedSlot {
  date: string;
  time: string;
}

export function sameSlot(a: TimedSlot, b: TimedSlot): boolean {
  return a.date === b.date && a.time === b.time;
}

export function matchEvent(ref: AppointmentRef, events: CalendarEventFact[]): CalendarEventFact[] {
  return events.filter(
    (e) =>
      e.date === ref.date &&
      (ref.time === null || e.time === ref.time) &&
      sharesWords(e.title, appointmentTitle(ref.kind, ref.time)),
  );
}

export function isBeyondFacts(date: string, { now, timezone }: Clock): boolean {
  return daysBetween(localDate(now, timezone), date) > MAX_DAYS_AHEAD;
}

export function factsCover(date: string, clock: Clock): boolean {
  return date >= localDate(clock.now, clock.timezone) && !isBeyondFacts(date, clock);
}

export function isPlausibleLength(minutes: number): boolean {
  return (
    Number.isInteger(minutes) && minutes >= MIN_DURATION_MINUTES && minutes <= MAX_DURATION_MINUTES
  );
}

export function appointmentFields<A extends CheckedAppointment>(
  appointment: A,
  clock: Clock,
): A | null {
  const { date, time, durationMinutes } = appointment;
  if (zonedInstant(date, time, clock.timezone) < clock.now) return null;
  if (!factsCover(date, clock)) return null;
  if (durationMinutes !== null && !isPlausibleLength(durationMinutes)) return null;
  return appointment;
}

export function overlaps(a: Appointment, b: CalendarEventFact, timezone: string): boolean {
  const aStart = zonedInstant(a.date, a.time, timezone);
  const bStart = zonedInstant(b.date, b.time, timezone);
  const aEnd = aStart + (a.durationMinutes ?? ASSUMED_DURATION_MINUTES) * MINUTE_MS;
  const bEnd = bStart + (b.durationMinutes ?? ASSUMED_DURATION_MINUTES) * MINUTE_MS;
  return aStart < bEnd && bStart < aEnd;
}
