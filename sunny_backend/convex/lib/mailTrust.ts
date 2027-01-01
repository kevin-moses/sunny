import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { actorUserId, loadHousehold } from "./access";
import type { Actor } from "./access";
import { audit } from "./audit";
import { appError } from "./errors";
import { changedCalendar, escalatedEffect } from "./mailFacts";
import { releaseQueue, startQueue } from "./mailQueue";
import { isPast } from "./mailReading";
import type { Clock, MailSender } from "./mailTypes";
import { DAY_MS } from "./time";
import { isFrom, senderKey, trustIn } from "./trustedSenders";

const REREAD_LOOKBACK_MS = 14 * DAY_MS;

function needsReread(item: Doc<"mailItems">, clock: Clock): boolean {
  const { state, effects = [], reading } = item;
  return (
    state === "done" &&
    escalatedEffect(item) !== undefined &&
    !changedCalendar(effects) &&
    !(reading && isPast(reading, clock))
  );
}

async function emailsToReread(
  ctx: QueryCtx,
  trust: Doc<"trustedSenders">,
  clock: Clock,
): Promise<Id<"mailItems">[]> {
  const { householdId, address } = trust;
  const mailbox = await ctx.db
    .query("mailboxes")
    .withIndex("by_household", (q) => q.eq("householdId", householdId))
    .unique();
  if (mailbox === null) return [];
  const items = await ctx.db
    .query("mailItems")
    .withIndex("by_household_sender", (q) =>
      q
        .eq("householdId", householdId)
        .eq("sender.address", address)
        .gte("receivedAt", clock.now - REREAD_LOOKBACK_MS),
    )
    .collect();
  return items
    .filter(({ sender, account }) => account === mailbox.accountEmail && isFrom(trust, sender))
    .filter((item) => needsReread(item, clock))
    .map(({ _id }) => _id);
}

async function trustableSender(
  ctx: QueryCtx,
  householdId: Id<"households">,
  itemId: Id<"mailItems">,
): Promise<MailSender> {
  const item = await ctx.db.get(itemId);
  if (item === null || item.householdId !== householdId) {
    throw appError("not_found", "Email not found; use a mail_item_id from get_emails");
  }
  const { sender } = item;
  if (sender === undefined) {
    throw appError("invalid", "Sunny could not read who sent this email, so it cannot be trusted");
  }
  if (!sender.authenticated) {
    throw appError(
      "invalid",
      "Gmail could not verify that this email came from the address it shows, so this sender cannot be trusted",
    );
  }
  return sender;
}

async function addTrust(
  ctx: MutationCtx,
  actor: Actor,
  householdId: Id<"households">,
  sender: MailSender,
  mailItemId: Id<"mailItems">,
  now: number,
): Promise<Doc<"trustedSenders">> {
  const trustId = await ctx.db.insert("trustedSenders", {
    householdId,
    ...senderKey(sender),
    name: sender.name,
    approvedBy: actorUserId(actor),
    approvedAt: now,
    rereadQueue: [],
  });
  const trust = (await ctx.db.get(trustId))!;
  await audit(ctx, {
    householdId,
    actor,
    action: "trust",
    entity: "trusted_sender",
    entityId: trustId,
    detail: { address: trust.address, name: trust.name, mailItemId },
  });
  return trust;
}

export async function trustSenderCore(
  ctx: MutationCtx,
  actor: Actor,
  householdId: Id<"households">,
  itemId: Id<"mailItems">,
  now: number,
): Promise<{ trust: Doc<"trustedSenders">; alreadyTrusted: boolean }> {
  const sender = await trustableSender(ctx, householdId, itemId);
  const existing = await trustIn(ctx, householdId, sender);
  const trust = existing ?? (await addTrust(ctx, actor, householdId, sender, itemId, now));
  if (trust.rereadQueue.length === 0) {
    const { timezone } = await loadHousehold(ctx, householdId);
    await startQueue(ctx, trust._id, await emailsToReread(ctx, trust, { now, timezone }), now);
  }
  return { trust: (await ctx.db.get(trust._id))!, alreadyTrusted: existing !== null };
}

export async function untrustSenderCore(
  ctx: MutationCtx,
  actor: Actor,
  householdId: Id<"households">,
  trustId: Id<"trustedSenders">,
  now: number,
): Promise<Doc<"trustedSenders">> {
  const trust = await ctx.db.get(trustId);
  if (trust === null || trust.householdId !== householdId) {
    throw appError(
      "not_found",
      "Trusted sender not found; use a trusted_sender_id from get_emails",
    );
  }
  await ctx.db.delete(trustId);
  await releaseQueue(ctx, trust.rereadQueue, now);
  await audit(ctx, {
    householdId,
    actor,
    action: "untrust",
    entity: "trusted_sender",
    entityId: trustId,
    detail: { address: trust.address, name: trust.name },
  });
  return trust;
}
