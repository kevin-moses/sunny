import type { Doc } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { Actor } from "./access";
import { postMail } from "./chatPosts";
import { pushEscalation } from "./mailEffects";
import { isStale } from "./mailPolicy";
import type { MailHeader } from "./mailTypes";
import { offerNotice } from "./phoneOfferText";
import { setOfferState, targetIsUnchanged, targetKeyOf } from "./phoneOffers";
import { dialledDigits } from "./phoneNumbers";
import { entriesInOrder } from "./profileReads";
import { DAY_MS, localMidnight } from "./time";
import type { MailEffectRecord, PhoneFinding } from "./validators";

export const MAX_OFFERS_PER_DAY = 3;
const NEW_SENDER_MS = 7 * DAY_MS;
const MAIL_AGENT: Actor = { kind: "agent" };

interface OfferScope {
  ctx: MutationCtx;
  household: Doc<"households">;
  item: Doc<"mailItems">;
  header: MailHeader;
  alreadyPushed: boolean;
  now: number;
}

export async function offersAreUsedUp(
  ctx: QueryCtx,
  household: Doc<"households">,
  now: number,
): Promise<boolean> {
  const today = await ctx.db
    .query("phoneOffers")
    .withIndex("by_household", (q) =>
      q
        .eq("householdId", household._id)
        .gte("_creationTime", localMidnight(now, household.timezone)),
    )
    .take(MAX_OFFERS_PER_DAY);
  return today.length >= MAX_OFFERS_PER_DAY;
}

async function isNewSender(
  ctx: QueryCtx,
  householdId: Doc<"households">["_id"],
  { sender, receivedAt }: MailHeader,
): Promise<boolean> {
  const earlier = await ctx.db
    .query("mailItems")
    .withIndex("by_household_sender", (q) =>
      q
        .eq("householdId", householdId)
        .eq("sender.address", sender.address)
        .lt("receivedAt", receivedAt - NEW_SENDER_MS),
    )
    .filter((q) => q.eq(q.field("sender.authenticated"), true))
    .first();
  return earlier === null;
}

function wasAnswered({ state }: Doc<"phoneOffers">): boolean {
  return state.kind !== "superseded";
}

export async function offerPhone(
  scope: OfferScope,
  offer: NonNullable<PhoneFinding["offer"]>,
): Promise<MailEffectRecord[]> {
  const { ctx, household, item, header, now } = scope;
  const householdId = household._id;
  if (!targetIsUnchanged(await entriesInOrder(ctx, householdId), offer)) return [];
  if (await offersAreUsedUp(ctx, household, now)) return [];
  const targetKey = targetKeyOf(offer.target);
  const earlier = await ctx.db
    .query("phoneOffers")
    .withIndex("by_household_target", (q) =>
      q.eq("householdId", householdId).eq("targetKey", targetKey),
    )
    .collect();
  const digits = dialledDigits(offer.phone);
  if (earlier.some((o) => wasAnswered(o) && dialledDigits(o.phone) === digits)) return [];
  if (earlier.some((o) => o.receivedAt > header.receivedAt)) return [];
  for (const old of earlier.filter((o) => o.state.kind === "pending")) {
    await setOfferState(ctx, MAIL_AGENT, old, {
      kind: "superseded",
      because: "newer_offer",
      at: now,
    });
  }
  const offerId = await ctx.db.insert("phoneOffers", {
    householdId,
    mailItemId: item._id,
    targetKey,
    ...offer,
    senderIsNew: await isNewSender(ctx, householdId, header),
    receivedAt: header.receivedAt,
    state: { kind: "pending" },
  });
  const notice = offerNotice(offer.target.name);
  await postMail(ctx, household, item, notice, now, offerId);
  const pushed =
    !scope.alreadyPushed &&
    !isStale({ receivedAt: header.receivedAt, now }) &&
    (await pushEscalation(ctx, household, item, notice));
  return [{ kind: "phone_offered", offerId, pushed }];
}
