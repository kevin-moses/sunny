import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { recordedHeader } from "./mailFacts";
import { displayHeader } from "./mailProse";
import type { DisplayHeader } from "./mailTypes";
import { offerReader, showOffer } from "./phoneOffers";
import type { PhoneOfferView, ShownOffer } from "./phoneOffers";
import { DAY_MS, localDate } from "./time";

const DIGEST_LOOKBACK_MS = 3 * DAY_MS;

export interface ChatPostView {
  id: Id<"chatPosts">;
  householdId: Id<"households">;
  kind: Doc<"chatPosts">["kind"];
  body: string;
  localDate: string;
  createdAt: number;
  mailHeader: DisplayHeader | null;
  phoneOffer: PhoneOfferView | null;
}

function phoneOfferIdOf(row: Doc<"chatPosts">): Id<"phoneOffers"> | null {
  return row.kind === "mail" ? (row.phoneOfferId ?? null) : null;
}

function toPostView(row: Doc<"chatPosts">, shown: ShownOffer | null): ChatPostView {
  return {
    id: row._id,
    householdId: row.householdId,
    kind: row.kind,
    body: shown?.body ?? row.body,
    localDate: row.localDate,
    createdAt: row._creationTime,
    mailHeader: row.kind === "mail" ? (row.mailHeader ?? null) : null,
    phoneOffer: shown?.offer ?? null,
  };
}

export async function postDigest(
  ctx: MutationCtx,
  digest: Doc<"digests">,
  text: string,
): Promise<void> {
  await ctx.db.insert("chatPosts", {
    householdId: digest.householdId,
    kind: "digest",
    body: text,
    localDate: digest.localDate,
    digestId: digest._id,
  });
}

export async function postMail(
  ctx: MutationCtx,
  household: Doc<"households">,
  item: Doc<"mailItems">,
  body: string,
  now: number,
  phoneOfferId?: Id<"phoneOffers">,
): Promise<Id<"chatPosts">> {
  const header = recordedHeader(item);
  return await ctx.db.insert("chatPosts", {
    householdId: household._id,
    kind: "mail",
    body,
    localDate: localDate(now, household.timezone),
    mailItemId: item._id,
    phoneOfferId,
    ...(header === null
      ? {}
      : { mailHeader: displayHeader({ ...header, timezone: household.timezone }) }),
  });
}

export async function postNotice(
  ctx: MutationCtx,
  household: Doc<"households">,
  body: string,
  now: number,
): Promise<void> {
  await ctx.db.insert("chatPosts", {
    householdId: household._id,
    kind: "mailbox",
    body,
    localDate: localDate(now, household.timezone),
  });
}

export async function lastDigestAt(
  ctx: QueryCtx,
  householdId: Id<"households">,
  now: number,
): Promise<number> {
  const earliest = now - DIGEST_LOOKBACK_MS;
  const last = await ctx.db
    .query("chatPosts")
    .withIndex("by_household", (q) =>
      q.eq("householdId", householdId).gte("_creationTime", earliest),
    )
    .order("desc")
    .filter((q) => q.eq(q.field("kind"), "digest"))
    .first();
  return last?._creationTime ?? earliest;
}

export async function recentPosts(
  ctx: QueryCtx,
  householdId: Id<"households">,
  limit: number,
  canEdit: boolean,
): Promise<ChatPostView[]> {
  const rows = await ctx.db
    .query("chatPosts")
    .withIndex("by_household", (q) => q.eq("householdId", householdId))
    .order("desc")
    .take(limit);
  const offers = await Promise.all(
    rows.map(async (row) => {
      const offerId = phoneOfferIdOf(row);
      return offerId === null ? null : await ctx.db.get(offerId);
    }),
  );
  const found = offers.filter((offer) => offer !== null);
  if (found.length === 0) return rows.map((row) => toPostView(row, null));
  const reader = await offerReader(ctx, householdId, canEdit, found);
  return rows.map((row, i) => {
    const offer = offers[i] ?? null;
    return toPostView(row, offer === null ? null : showOffer(reader, offer));
  });
}
