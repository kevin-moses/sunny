import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { Actor } from "./access";
import { memberNames } from "./access";
import { audit } from "./audit";
import { canonicalJson } from "./contentHash";
import { offerText } from "./phoneOfferText";
import type { OfferFacts, OfferPlace } from "./phoneOfferText";
import { proofOf } from "./displayFetches";
import type { NumberProof } from "./displayFetches";
import { entriesInOrder } from "./profileReads";
import { loadShownWall } from "./shownWall";
import type { ShownWall } from "./shownWall";
import { textKey } from "./text";
import type { PhoneOfferState, PhoneTarget } from "./validators";
import { entrySnapshotOf } from "./wall";

type Entry = Doc<"lifeProfileEntries">;

export interface PhoneOfferView {
  id: Id<"phoneOffers">;
  action: "decide" | "undo" | null;
  replaces: boolean;
}

export interface ShownOffer {
  body: string;
  offer: PhoneOfferView;
}

interface OfferReader {
  canEdit: boolean;
  names: ReadonlyMap<string, string>;
  entries: Entry[];
  wall: Pick<ShownWall, "display" | "shown" | "places">;
}

export function isNoteOnWall(entry: Entry): boolean {
  return entry.phone === undefined && entry.wall !== undefined;
}

export function targetKeyOf(target: PhoneTarget): string {
  return target.kind === "entry" ? `entry:${target.entryId}` : `office:${textKey(target.name)}`;
}

export function entryNamed(entries: Entry[], name: string): Entry | null {
  return entries.find((entry) => textKey(entry.name) === textKey(name)) ?? null;
}

export function targetIsUnchanged(
  entries: Entry[],
  { target, previousPhone }: Pick<Doc<"phoneOffers">, "target" | "previousPhone">,
): boolean {
  if (target.kind === "office") return entryNamed(entries, target.name) === null;
  const entry = entries.find((e) => e._id === target.entryId);
  return (
    entry !== undefined &&
    entry.name === target.name &&
    (entry.phone ?? null) === previousPhone &&
    !isNoteOnWall(entry)
  );
}

export function canUndo(entries: Entry[], { state }: Doc<"phoneOffers">): boolean {
  if (state.kind !== "approved") return false;
  const entry = entries.find((e) => e._id === state.entryId);
  return (
    entry !== undefined && canonicalJson(entrySnapshotOf(entry)) === canonicalJson(state.after)
  );
}

export async function setOfferState(
  ctx: MutationCtx,
  actor: Actor,
  offer: Doc<"phoneOffers">,
  state: PhoneOfferState,
): Promise<void> {
  await ctx.db.patch(offer._id, { state });
  await audit(ctx, {
    householdId: offer.householdId,
    actor,
    action: `phone_offer_${state.kind}`,
    entity: "phoneOffer",
    entityId: offer._id,
    detail: {
      target: offer.target,
      phone: offer.phone,
      previousPhone: offer.previousPhone,
      mailItemId: offer.mailItemId,
      ...(state.kind === "superseded" ? { because: state.because } : {}),
    },
  });
}

function dependsOnEntry({ state }: Doc<"phoneOffers">): boolean {
  return state.kind === "pending" || state.kind === "approved";
}

export async function offerReader(
  ctx: QueryCtx,
  householdId: Id<"households">,
  canEdit: boolean,
  offers: Doc<"phoneOffers">[],
): Promise<OfferReader> {
  const names = await memberNames(ctx, householdId);
  if (!offers.some(dependsOnEntry)) {
    const wall = { display: { kind: "none" }, shown: {}, places: new Map() } as const;
    return { canEdit, names, entries: [], wall };
  }
  const [entries, wall] = await Promise.all([
    entriesInOrder(ctx, householdId),
    loadShownWall(ctx, householdId, Date.now()),
  ]);
  return { canEdit, names, entries, wall };
}

function placeOf(reader: OfferReader, entry: Entry | null): OfferPlace {
  if (entry === null) return "off_wall";
  return (
    reader.wall.places.get(entry._id) ?? (entry.wall === undefined ? "off_wall" : "another_day")
  );
}

function proofFor(
  { wall }: OfferReader,
  entryId: Id<"lifeProfileEntries"> | undefined,
  phone: string | null | undefined,
): NumberProof {
  return entryId === undefined || phone == null
    ? { had: false, mayHaveHad: false }
    : proofOf(wall.shown, { entryId, phone });
}

function entryIdOf({ state, target }: Doc<"phoneOffers">): Id<"lifeProfileEntries"> | undefined {
  if (state.kind === "approved") return state.entryId;
  return target.kind === "entry" ? target.entryId : undefined;
}

function entryOf(reader: OfferReader, offer: Doc<"phoneOffers">): Entry | null {
  const id = entryIdOf(offer);
  return reader.entries.find((entry) => entry._id === id) ?? null;
}

function shownState(reader: OfferReader, offer: Doc<"phoneOffers">): OfferFacts["state"] {
  const { state } = offer;
  switch (state.kind) {
    case "pending":
      return targetIsUnchanged(reader.entries, offer)
        ? { kind: "pending" }
        : { kind: "superseded", because: "entry_changed" };
    case "superseded":
      return { kind: "superseded", because: state.because };
    case "approved":
      return {
        kind: "approved",
        by: reader.names.get(state.by) ?? null,
        stillThere: entryOf(reader, offer)?.phone === state.after.phone,
      };
    case "kept":
    case "undone":
      return { kind: state.kind, by: reader.names.get(state.by) ?? null };
  }
}

function actionOf(
  reader: OfferReader,
  offer: Doc<"phoneOffers">,
  state: OfferFacts["state"],
): PhoneOfferView["action"] {
  if (!reader.canEdit) return null;
  if (state.kind === "pending") return "decide";
  return canUndo(reader.entries, offer) ? "undo" : null;
}

export function showOffer(reader: OfferReader, offer: Doc<"phoneOffers">): ShownOffer {
  const state = shownState(reader, offer);
  return {
    body: offerText({
      name: offer.target.name,
      isNewContact: offer.target.kind === "office",
      phone: offer.phone,
      previousPhone: offer.previousPhone,
      saysChanged: offer.saysChanged,
      senderIsNew: offer.senderIsNew,
      display: reader.wall.display,
      place: placeOf(reader, entryOf(reader, offer)),
      newNumber: proofFor(reader, entryIdOf(offer), offer.phone),
      oldNumber: proofFor(reader, entryIdOf(offer), offer.previousPhone),
      state,
    }),
    offer: {
      id: offer._id,
      action: actionOf(reader, offer, state),
      replaces: offer.previousPhone !== null,
    },
  };
}
