import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { updateEventCore } from "../calendar";
import type { EventChanges } from "../calendar";
import type { Actor } from "./access";
import { postNotice } from "./chatPosts";
import type { EventJson } from "./occurrences";
import { dateLabel, formatTime12, weekdayName } from "./time";

function leaveTimeRemovedNotice(event: EventJson, removed: string): string {
  const when = `${weekdayName(event.startsOn)}, ${dateLabel(event.startsOn)} at ${formatTime12(event.startTime)}`;
  return `${event.title} is now on ${when}, so Sunny removed its old leave time, ${formatTime12(removed)}. The display won't show when to leave until you tell Sunny the new time.`;
}

export async function followOutsideChange(
  ctx: MutationCtx,
  actor: Actor,
  household: Doc<"households">,
  eventId: Id<"events">,
  changes: EventChanges,
  now: number,
): Promise<void> {
  const event = await updateEventCore(ctx, actor, household._id, eventId, changes, now);
  if (event.removedLeaveAt === null) return;
  await postNotice(ctx, household, leaveTimeRemovedNotice(event, event.removedLeaveAt), now);
}
