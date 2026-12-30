import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { setOffCalendarCore, updateEventCore } from "../calendar";
import type { EventChanges } from "../calendar";
import type { Actor } from "./access";
import { postNotice } from "./chatPosts";
import { alteredDetails, removedAnything } from "./leavePlan";
import type { AlteredDetail, LeavePlan } from "./leavePlan";
import { caregiverText, when } from "./mailProse";
import type { EventJson } from "./occurrences";
import type { EndedWeekday, OffCalendar } from "./offCalendar";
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

export interface LostDates {
  dates: string[];
  ended: EndedWeekday[];
}

function lostDatesInWords(event: Doc<"events">, { dates, ended }: LostDates) {
  const wholeSeries = ended.length === event.repeatDays?.length;
  const firstDate = ended.map(({ from }) => from).sort()[0];
  const from =
    wholeSeries && firstDate !== undefined
      ? [`from ${datesInWords([firstDate])} on`]
      : ended.map((end) => `on ${weekdayName(end.from)}s from ${dateLabel(end.from)} on`);
  const single = dates.length === 1 && ended.length === 0;
  return {
    where: [...(dates.length === 0 ? [] : [`on ${datesInWords(dates)}`]), ...from].join(" and "),
    then:
      wholeSeries && dates.length === 0
        ? "from then on"
        : `on ${single ? "that date" : "those dates"}`,
  };
}

function datesGoneNotice(
  event: Doc<"events">,
  lost: LostDates,
  replacement: EventStart | null,
): string {
  const { title, startTime, leaveAt } = event;
  const { where, then } = lostDatesInWords(event, lost);
  const effect =
    leaveAt === undefined
      ? `${then} it is without the plan for leaving`
      : `${then} the display won't show when to leave (leave at ${formatTime12(leaveAt)})`;
  const unless = lost.ended.length === 0 ? "" : ", unless the calendar gets a later date again";
  return caregiverText([
    `The linked calendar no longer has "${title}" at ${formatTime12(startTime)} ${where}.${similarEntry(replacement)}`,
    `It is still in Sunny, but ${effect}${unless}. The other dates stay as they were. If it is still on, tell Sunny.`,
  ]);
}

export async function noteLostDates(
  ctx: MutationCtx,
  actor: Actor,
  household: Doc<"households">,
  event: Doc<"events">,
  offCalendar: OffCalendar | undefined,
  lost: LostDates,
  replacement: EventStart | null,
  now: number,
): Promise<void> {
  await setOffCalendarCore(ctx, actor, event, offCalendar);
  if (lost.dates.length + lost.ended.length === 0 || !removedAnything(event)) return;
  await postNotice(ctx, household, datesGoneNotice(event, lost, replacement), now);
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
    withoutPlan: _,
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
