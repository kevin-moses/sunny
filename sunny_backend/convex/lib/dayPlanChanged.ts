import type { Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import type { Actor } from "./access";
import { wallDayPlanChanged } from "./wallRefresh";
import { requestWidgetRefresh } from "./widgetRefresh";

export async function dayPlanChanged(
  ctx: MutationCtx,
  actor: Actor,
  householdId: Id<"households">,
): Promise<void> {
  await requestWidgetRefresh(ctx, actor, householdId);
  await wallDayPlanChanged(ctx, householdId);
}
