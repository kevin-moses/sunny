import { v } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { internalQuery, mutation } from "./_generated/server";
import type { MutationCtx } from "./_generated/server";
import { loadHousehold, requireEditor } from "./lib/access";
import type { CaregiverActor } from "./lib/access";
import { appError } from "./lib/errors";
import type { PhoneContact } from "./lib/phoneJudge";
import { offersAreUsedUp } from "./lib/phoneOfferEffects";
import {
  canUndo,
  entryNamed,
  isNoteOnWall,
  setOfferState,
  targetIsUnchanged,
} from "./lib/phoneOffers";
import { entriesInOrder } from "./lib/profileReads";
import type { PhoneOfferState } from "./lib/validators";
import { entrySnapshotOf, phoneOnEntryOf } from "./lib/wall";
import { addEntryCore, removeEntryCore, updateEntryCore } from "./profile";

const MAX_CONTACTS = 40;
const CALLED = ["person", "doctor", "place"];
const NO_LONGER_APPLIES =
  "This number can no longer be used from here, because the contact was changed after the email came. Nothing was changed.";
const NOTHING_TO_UNDO = "The contact was changed after this, so it cannot be undone here.";

interface OfferAnswer {
  state: PhoneOfferState["kind"];
  refused: string | null;
}

export const contacts = internalQuery({
  args: { itemId: v.id("mailItems"), office: v.union(v.null(), v.string()) },
  handler: async (ctx, { itemId, office }): Promise<PhoneContact[]> => {
    const item = await ctx.db.get(itemId);
    if (item === null) return [];
    const household = await loadHousehold(ctx, item.householdId);
    if (await offersAreUsedUp(ctx, household, Date.now())) return [];
    const entries = await entriesInOrder(ctx, household._id);
    const called = entries.filter(
      (entry) =>
        !isNoteOnWall(entry) && (CALLED.includes(entry.category) || entry.phone !== undefined),
    );
    const known = called.slice(0, MAX_CONTACTS).map((entry): PhoneContact => ({
      target: { kind: "entry", entryId: entry._id, name: entry.name },
      category: entry.category,
      phone: entry.phone ?? null,
    }));
    if (office === null || entryNamed(entries, office) !== null) return known;
    return [...known, { target: { kind: "office", name: office }, category: "place", phone: null }];
  },
});

async function loadForEditor(
  ctx: MutationCtx,
  offerId: Id<"phoneOffers">,
): Promise<{ offer: Doc<"phoneOffers">; actor: CaregiverActor }> {
  const offer = await ctx.db.get(offerId);
  if (offer === null) throw appError("not_found", "Offer not found");
  return { offer, actor: await requireEditor(ctx, offer.householdId) };
}

async function approve(
  ctx: MutationCtx,
  actor: CaregiverActor,
  offer: Doc<"phoneOffers">,
  entries: Doc<"lifeProfileEntries">[],
): Promise<PhoneOfferState> {
  const { target, phone, householdId } = offer;
  const decided = { kind: "approved", by: actor.userId, at: Date.now() } as const;
  if (target.kind === "office") {
    const { row } = await addEntryCore(ctx, actor, householdId, {
      category: "place",
      name: target.name,
      phone,
      wall: { show: "always" },
    });
    return { ...decided, entryId: row._id, before: null, after: entrySnapshotOf(row) };
  }
  const entry = entries.find((e) => e._id === target.entryId);
  if (entry === undefined) throw new Error("An unchanged phone offer has no entry");
  const changed = await updateEntryCore(ctx, actor, householdId, entry._id, {
    phone,
    wall: entry.wall ?? { show: "always" },
  });
  return {
    ...decided,
    entryId: entry._id,
    before: phoneOnEntryOf(entry),
    after: entrySnapshotOf(changed),
  };
}

export const decide = mutation({
  args: { offerId: v.id("phoneOffers"), use: v.boolean() },
  handler: async (ctx, { offerId, use }): Promise<OfferAnswer> => {
    const { offer, actor } = await loadForEditor(ctx, offerId);
    if (offer.state.kind !== "pending") return { state: offer.state.kind, refused: null };
    const entries = await entriesInOrder(ctx, offer.householdId);
    if (!targetIsUnchanged(entries, offer)) {
      await setOfferState(ctx, actor, offer, {
        kind: "superseded",
        because: "entry_changed",
        at: Date.now(),
      });
      return { state: "superseded", refused: NO_LONGER_APPLIES };
    }
    const state: PhoneOfferState = use
      ? await approve(ctx, actor, offer, entries)
      : { kind: "kept", by: actor.userId, at: Date.now() };
    await setOfferState(ctx, actor, offer, state);
    return { state: state.kind, refused: null };
  },
});

export const undo = mutation({
  args: { offerId: v.id("phoneOffers") },
  handler: async (ctx, { offerId }): Promise<OfferAnswer> => {
    const { offer, actor } = await loadForEditor(ctx, offerId);
    const { state, householdId } = offer;
    if (state.kind === "undone") return { state: "undone", refused: null };
    if (state.kind !== "approved") throw appError("invalid", "There is nothing to undo");
    if (!canUndo(await entriesInOrder(ctx, householdId), offer)) {
      return { state: "approved", refused: NOTHING_TO_UNDO };
    }
    if (state.before === null) {
      await removeEntryCore(ctx, actor, householdId, state.entryId);
    } else {
      const { phone, wall } = state.before;
      await updateEntryCore(ctx, actor, householdId, state.entryId, { phone, wall });
    }
    await setOfferState(ctx, actor, offer, {
      kind: "undone",
      by: actor.userId,
      at: Date.now(),
    });
    return { state: "undone", refused: null };
  },
});
