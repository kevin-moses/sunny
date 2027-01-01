import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";

export async function householdMailbox(
  ctx: QueryCtx,
  householdId: Id<"households">,
): Promise<Doc<"mailboxes"> | null> {
  return await ctx.db
    .query("mailboxes")
    .withIndex("by_household", (q) => q.eq("householdId", householdId))
    .unique();
}

export function isFromMailbox(item: Doc<"mailItems">, mailbox: Doc<"mailboxes">): boolean {
  return item.account === mailbox.accountEmail;
}
