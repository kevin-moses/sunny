import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { updateEventCore } from "../calendar";
import type { EventChanges } from "../calendar";
import type { Actor } from "./access";
import { postNotice } from "./chatPosts";
import { alteredDetails, removedAnything } from "./leavePlan";
import type { AlteredDetail, LeavePlan } from "./leavePlan";
import { caregiverText, when } from "./mailProse";
import type { EventJson } from "./occurrences";
import { formatTime12 } from "./time";

type EventStart = Pick<Doc<"events">, "startsOn" | "startTime">;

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
    replacement === null
      ? gone
      : `${gone} It has a similar entry on ${when(replacement.startsOn, replacement.startTime)}, which you can see in the app.`,
    `Sunny removed the ${planWithTime(event)} too. If this appointment is still on, tell Sunny again when to leave.`,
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

export async function followOutsideChange(
  ctx: MutationCtx,
  source: OutsideSource,
  actor: Actor,
  household: Doc<"households">,
  before: Doc<"events">,
  changes: EventChanges,
  now: number,
): Promise<void> {
  const { removedPlan, ...event } = await updateEventCore(
    ctx,
    actor,
    household._id,
    before._id,
    changes,
    now,
    "outside",
  );
  if (!removedAnything(removedPlan)) return;
  const altered = alteredDetails(before, { ...event, place: event.place ?? undefined });
  await postNotice(
    ctx,
    household,
    planRemovedNotice(source, before, event, altered, removedPlan),
    now,
  );
}
