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

function planRemovedNotice(
  source: OutsideSource,
  before: Doc<"events">,
  event: EventJson,
  altered: AlteredDetail[],
  removed: LeavePlan,
): string {
  const oldTime =
    removed.leaveAt === undefined ? "" : ` (leave at ${formatTime12(removed.leaveAt)})`;
  return caregiverText([
    `${source} changed "${before.title}", planned for ${when(before.startsOn, before.startTime)}. It ${whatChanged(altered, event)}.`,
    `Sunny removed the old plan for leaving${oldTime}. The display won't show when to leave until you tell Sunny again.`,
  ]);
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
