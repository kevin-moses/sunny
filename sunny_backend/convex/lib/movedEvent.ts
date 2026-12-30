import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { setNoLeaveDatesCore, updateEventCore } from "../calendar";
import type { EventChanges } from "../calendar";
import type { Actor } from "./access";
import { postNotice } from "./chatPosts";
import { alteredDetails, removedAnything } from "./leavePlan";
import type { AlteredDetail, LeavePlan } from "./leavePlan";
import { caregiverText, when } from "./mailProse";
import type { EventJson } from "./occurrences";
import { dateLabel, formatTime12, weekdayName } from "./time";

type EventStart = Pick<Doc<"events">, "startsOn" | "startTime">;

const MAX_NAMED_DATES = 3;

export type OutsideSource = "The linked calendar" | "An email";

function whatChanged(altered: AlteredDetail[], event: EventJson): string {
  const moved = altered.includes("date") || altered.includes("time");
  const details = [
    ...(altered.includes("title") ? ["a new title"] : []),
    ...(altered.includes("place") ? ["a different place"] : []),
  ];
  const inApp =
    details.length === 0 ? "" : `${details.join(" and ")}, which you can see in the app`;
  if (!moved) return `now has ${inApp}`;
  const time = `is now on ${when(event.startsOn, event.startTime)}`;
  return inApp === "" ? time : `${time} and has ${inApp}`;
}

function planWithTime({ leaveAt }: LeavePlan): string {
  return `plan for leaving${leaveAt === undefined ? "" : ` (leave at ${formatTime12(leaveAt)})`}`;
}

function planRemovedNotice(
  source: OutsideSource,
  before: Doc<"events">,
  event: EventJson,
  altered: AlteredDetail[],
  removed: LeavePlan,
): string {
  return caregiverText([
    `${source} changed "${before.title}", planned for ${when(before.startsOn, before.startTime)}. It ${whatChanged(altered, event)}.`,
    `Sunny removed the old ${planWithTime(removed)}. The display won't show when to leave until you tell Sunny again.`,
  ]);
}

function similarEntry(replacement: EventStart | null): string {
  return replacement === null
    ? ""
    : ` It has a similar entry on ${when(replacement.startsOn, replacement.startTime)}, which you can see in the app.`;
}

const TELL_AGAIN = "If this appointment is still on, tell Sunny again when to leave.";

function plannedEventGoneNotice(
  event: Doc<"events">,
  replacement: EventStart | null,
  calendarRemoved: boolean,
): string {
  const planned = `"${event.title}", planned for ${when(event.startsOn, event.startTime)}`;
  const gone = calendarRemoved
    ? `The linked calendar was disconnected, so Sunny removed ${planned}.`
    : `The linked calendar no longer has ${planned}.`;
  return caregiverText([
    `${gone}${similarEntry(replacement)}`,
    `Sunny removed the ${planWithTime(event)} too. ${TELL_AGAIN}`,
  ]);
}

export async function tellPlannedEventGone(
  ctx: MutationCtx,
  household: Doc<"households">,
  event: Doc<"events">,
  replacement: EventStart | null,
  calendarRemoved: boolean,
  now: number,
): Promise<void> {
  if (!removedAnything(event)) return;
  await postNotice(
    ctx,
    household,
    plannedEventGoneNotice(event, replacement, calendarRemoved),
    now,
  );
}

function entryGoneNotice(event: Doc<"events">, replacement: EventStart | null): string {
  const planned =
    event.repeatDays === undefined ? `, planned for ${when(event.startsOn, event.startTime)}` : "";
  return caregiverText([
    `The linked calendar no longer has "${event.title}"${planned}.${similarEntry(replacement)}`,
    `It is still in Sunny, but Sunny removed the ${planWithTime(event)}. ${TELL_AGAIN}`,
  ]);
}

export async function removePlanOfGoneEntry(
  ctx: MutationCtx,
  actor: Actor,
  household: Doc<"households">,
  event: Doc<"events">,
  replacement: EventStart | null,
  now: number,
): Promise<void> {
  await updateEventCore(ctx, actor, household._id, event._id, {}, now, "entry_gone");
  await postNotice(ctx, household, entryGoneNotice(event, replacement), now);
}

function datesInWords(dates: string[]): string {
  const named = dates
    .slice(0, MAX_NAMED_DATES)
    .map((date) => `${weekdayName(date)}, ${dateLabel(date)}`);
  const more = dates.length - named.length;
  const parts = more === 0 ? named : [...named, `${more} more ${more === 1 ? "date" : "dates"}`];
  return parts.length === 1 ? parts[0]! : `${parts.slice(0, -1).join("; ")} and ${parts.at(-1)!}`;
}

function datesGoneNotice(
  event: Doc<"events">,
  gone: string[],
  replacement: EventStart | null,
): string {
  const { title, startTime, leaveAt } = event;
  const card =
    leaveAt === undefined
      ? "without the plan for leaving"
      : `but the display won't show when to leave (leave at ${formatTime12(leaveAt)})`;
  const those = gone.length === 1 ? "that date" : "those dates";
  return caregiverText([
    `The linked calendar no longer has "${title}" on ${datesInWords(gone)} at ${formatTime12(startTime)}.${similarEntry(replacement)}`,
    `The event is still in Sunny on ${those}, ${card}. The other dates keep the plan for leaving.`,
  ]);
}

export async function skipLeaveDates(
  ctx: MutationCtx,
  actor: Actor,
  household: Doc<"households">,
  event: Doc<"events">,
  dates: { skipped: string[] | undefined; gone: string[] },
  replacement: EventStart | null,
  now: number,
): Promise<void> {
  await setNoLeaveDatesCore(ctx, actor, event, dates.skipped);
  if (dates.gone.length === 0 || !removedAnything(event)) return;
  await postNotice(ctx, household, datesGoneNotice(event, dates.gone, replacement), now);
}

export async function followOutsideChange(
  ctx: MutationCtx,
  source: OutsideSource,
  actor: Actor,
  household: Doc<"households">,
  before: Doc<"events">,
  changes: EventChanges,
  now: number,
): Promise<void> {
  const {
    removedPlan,
    noLeaveDates: _,
    ...event
  } = await updateEventCore(ctx, actor, household._id, before._id, changes, now, "outside");
  if (!removedAnything(removedPlan)) return;
  const altered = alteredDetails(before, { ...event, place: event.place ?? undefined });
  await postNotice(
    ctx,
    household,
    planRemovedNotice(source, before, event, altered, removedPlan),
    now,
  );
}
