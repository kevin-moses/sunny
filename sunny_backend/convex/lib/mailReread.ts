import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { actorUserId, loadHousehold } from "./access";
import type { Actor } from "./access";
import { audit } from "./audit";
import { appError } from "./errors";
import { changedCalendar, escalatedEffect } from "./mailFacts";
import { TRIAGE_PICKUP_MS, enqueueTriage } from "./mailPool";
import { appointmentDate, appointmentIn } from "./mailReading";
import { isSameSender, senderKey, trustIn } from "./trustedSenders";
import { DAY_MS, localDate } from "./time";

const REREAD_LOOKBACK_MS = 14 * DAY_MS;

async function connectedAccount(
  ctx: QueryCtx,
  householdId: Id<"households">,
): Promise<string | null> {
  const mailbox = await ctx.db
    .query("mailboxes")
    .withIndex("by_household", (q) => q.eq("householdId", householdId))
    .unique();
  return mailbox?.accountEmail ?? null;
}

function isWorthRereading(item: Doc<"mailItems">, timezone: string, today: string): boolean {
  if (item.state !== "done" || escalatedEffect(item) === undefined) return false;
  if (changedCalendar(item.effects ?? [])) return false;
  const read = appointmentIn(item, timezone);
  const date = read === null ? null : appointmentDate(read);
  return date !== null && date >= today;
}

function isBeingReread(item: Doc<"mailItems">): boolean {
  return item.rereadFor !== undefined && (item.state === "queued" || item.state === "triaging");
}

async function recentFrom(
  ctx: QueryCtx,
  trust: Doc<"trustedSenders">,
  now: number,
): Promise<Doc<"mailItems">[]> {
  const account = await connectedAccount(ctx, trust.householdId);
  const items = await ctx.db
    .query("mailItems")
    .withIndex("by_household_sender", (q) =>
      q
        .eq("householdId", trust.householdId)
        .eq("sender.address", trust.address)
        .gte("receivedAt", now - REREAD_LOOKBACK_MS),
    )
    .collect();
  return items.filter(
    ({ sender, account: receivedBy }) =>
      receivedBy === account &&
      sender !== undefined &&
      sender.authenticated &&
      isSameSender(senderKey(sender), trust),
  );
}

async function readNext(
  ctx: MutationCtx,
  trust: Doc<"trustedSenders">,
  waiting: Id<"mailItems">[],
  now: number,
): Promise<void> {
  const queue = [...waiting];
  for (const itemId of waiting) {
    const item = await ctx.db.get(itemId);
    if (item !== null && isBeingReread(item)) {
      await ctx.db.patch(itemId, { rereadFor: trust._id });
      break;
    }
    if (item?.state === "done") {
      await ctx.db.patch(itemId, {
        state: "queued",
        leaseUntil: now + TRIAGE_PICKUP_MS,
        heldClaims: item.attempt,
        rereadFor: trust._id,
      });
      await enqueueTriage(ctx, itemId);
      break;
    }
    queue.shift();
  }
  await ctx.db.patch(trust._id, { rereadQueue: queue });
}

export async function rereadSettled(
  ctx: MutationCtx,
  item: Doc<"mailItems">,
  now: number,
): Promise<void> {
  if (item.rereadFor === undefined) return;
  await ctx.db.patch(item._id, { rereadFor: undefined });
  const trust = await ctx.db.get(item.rereadFor);
  if (trust === null) return;
  await readNext(
    ctx,
    trust,
    trust.rereadQueue.filter((id) => id !== item._id),
    now,
  );
}

async function startRereading(
  ctx: MutationCtx,
  trust: Doc<"trustedSenders">,
  timezone: string,
  now: number,
): Promise<number> {
  const today = localDate(now, timezone);
  const items = await recentFrom(ctx, trust, now);
  const waiting = [
    ...items.filter(isBeingReread),
    ...items.filter((item) => isWorthRereading(item, timezone, today)),
  ].map((item) => item._id);
  await readNext(ctx, trust, waiting, now);
  return waiting.length;
}

export interface Trusted {
  trust: Doc<"trustedSenders">;
  alreadyTrusted: boolean;
  rereading: number;
}

export async function trustSenderCore(
  ctx: MutationCtx,
  actor: Actor,
  householdId: Id<"households">,
  itemId: Id<"mailItems">,
  now: number,
): Promise<Trusted> {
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
  const existing = await trustIn(ctx, householdId, sender);
  if (existing !== null) {
    return { trust: existing, alreadyTrusted: true, rereading: existing.rereadQueue.length };
  }
  const household = await loadHousehold(ctx, householdId);
  const trustId = await ctx.db.insert("trustedSenders", {
    householdId,
    ...senderKey(sender),
    name: sender.name,
    approvedBy: actorUserId(actor),
    approvedAt: now,
    rereadQueue: [],
  });
  const trust = (await ctx.db.get(trustId))!;
  const rereading = await startRereading(ctx, trust, household.timezone, now);
  await audit(ctx, {
    householdId,
    actor,
    action: "trust",
    entity: "trusted_sender",
    entityId: trustId,
    detail: { address: trust.address, name: trust.name, mailItemId: itemId, rereading },
  });
  return { trust, alreadyTrusted: false, rereading };
}

export async function untrustSenderCore(
  ctx: MutationCtx,
  actor: Actor,
  householdId: Id<"households">,
  trustId: Id<"trustedSenders">,
): Promise<Doc<"trustedSenders">> {
  const trust = await ctx.db.get(trustId);
  if (trust === null || trust.householdId !== householdId) {
    throw appError(
      "not_found",
      "Trusted sender not found; use a trusted_sender_id from get_emails",
    );
  }
  await ctx.db.delete(trustId);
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
