import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import type { MailSender } from "./mailTypes";
import { textKey } from "./text";

type SenderKey = Pick<Doc<"trustedSenders">, "address" | "nameKey">;

export function senderKey(sender: Pick<MailSender, "address" | "name">): SenderKey {
  return { address: sender.address.toLowerCase(), nameKey: textKey(sender.name) };
}

export function isSameSender(a: SenderKey, b: SenderKey): boolean {
  return a.address === b.address && a.nameKey === b.nameKey;
}

export async function trustIn(
  ctx: QueryCtx,
  householdId: Id<"households">,
  sender: MailSender,
): Promise<Doc<"trustedSenders"> | null> {
  if (!sender.authenticated) return null;
  const { address, nameKey } = senderKey(sender);
  return await ctx.db
    .query("trustedSenders")
    .withIndex("by_household_sender", (q) =>
      q.eq("householdId", householdId).eq("address", address).eq("nameKey", nameKey),
    )
    .unique();
}

export async function trustedSendersOf(
  ctx: QueryCtx,
  householdId: Id<"households">,
): Promise<Doc<"trustedSenders">[]> {
  return await ctx.db
    .query("trustedSenders")
    .withIndex("by_household_sender", (q) => q.eq("householdId", householdId))
    .collect();
}
