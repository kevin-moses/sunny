import type { Doc } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { clockTime } from "./deviceWording";
import { isDue } from "./dueTask";
import { appError } from "./errors";
import { MAX_DIRECTION, MAX_DIRECTIONS } from "./eventLimits";
import { householdOccurrences, occurrenceJson } from "./occurrences";
import type { OccurrenceJson } from "./occurrences";
import { oneLine } from "./text";
import { addDays, isLocalTime, localDate, minutes, zonedInstant } from "./time";
import { todayInstances } from "./today";
import type { DayTask } from "./today";

export const LEAVE_CARD_LEAD_MS = minutes(60);

export type LeavingEvent = Pick<
  OccurrenceJson,
  | "eventId"
  | "label"
  | "startTime"
  | "localDate"
  | "startsAt"
  | "place"
  | "leaveAt"
  | "driver"
  | "directions"
>;

export interface LeavingCard {
  eventId: OccurrenceJson["eventId"];
  localDate: string;
  label: string;
  time: string;
  leaveAt: string;
  driver: string | null;
  place: string | null;
  directions: string[];
}

export function requireLeaveAt(leaveAt: string | undefined, startTime: string): string | undefined {
  if (leaveAt === undefined) return undefined;
  if (!isLocalTime(leaveAt)) throw appError("invalid", "Leave time must be HH:MM");
  if (leaveAt >= startTime) {
    throw appError(
      "invalid",
      `The leave time (${leaveAt}) must be before the event starts (${startTime}) on the same day`,
    );
  }
  return leaveAt;
}

export function cleanDirections(lines: string[] | undefined): string[] | undefined {
  const steps = (lines ?? []).map(oneLine).filter((line) => line !== "");
  if (steps.length === 0) return undefined;
  if (steps.length > MAX_DIRECTIONS) {
    throw appError(
      "invalid",
      `The display has room for ${MAX_DIRECTIONS} directions at most, and these are ${steps.length}`,
    );
  }
  steps.forEach((step, i) => {
    if (step.length > MAX_DIRECTION) {
      throw appError(
        "invalid",
        `Direction ${i + 1} is too long for the display: ${step.length} characters, ${MAX_DIRECTION} at most`,
      );
    }
  });
  return steps;
}

function leaveInstant(event: LeavingEvent, timezone: string): number | null {
  return event.leaveAt === null ? null : zonedInstant(event.localDate, event.leaveAt, timezone);
}

export function leavingEvent<T extends LeavingEvent>(
  events: T[],
  tasks: Pick<DayTask, "state" | "scheduledTime">[],
  timezone: string,
  now: number,
): T | null {
  if (tasks.some(isDue)) return null;
  const open = events.flatMap((event) => {
    const leavesAt = leaveInstant(event, timezone);
    const shown = leavesAt !== null && now >= leavesAt - LEAVE_CARD_LEAD_MS && now < event.startsAt;
    return shown ? [{ event, leavesAt }] : [];
  });
  open.sort((a, b) => a.leavesAt - b.leavesAt || a.event.startsAt - b.event.startsAt);
  return open[0]?.event ?? null;
}

export function leavingCard(event: LeavingEvent | null): LeavingCard | null {
  if (event === null || event.leaveAt === null) return null;
  return {
    eventId: event.eventId,
    localDate: event.localDate,
    label: event.label,
    time: clockTime(event.startTime),
    leaveAt: clockTime(event.leaveAt),
    driver: event.driver,
    place: event.place,
    directions: event.directions ?? [],
  };
}

export async function loadLeavingEvent(
  ctx: QueryCtx,
  household: Doc<"households">,
  now: number,
): Promise<OccurrenceJson | null> {
  const { _id: householdId, timezone } = household;
  const today = localDate(now, timezone);
  const [occurrences, tasks] = await Promise.all([
    householdOccurrences(ctx, householdId, timezone, today, addDays(today, 1)),
    todayInstances(ctx, householdId, now, null),
  ]);
  return leavingEvent(occurrences.map(occurrenceJson), tasks, timezone, now);
}
