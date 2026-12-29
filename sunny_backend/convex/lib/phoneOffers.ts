import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import type { Actor } from "./access";
import { memberNames } from "./access";
import { audit } from "./audit";
import { canonicalJson } from "./contentHash";
import { offerText } from "./phoneOfferText";
import type { OfferFacts, OnDisplay } from "./phoneOfferText";
import { entriesInOrder } from "./profileReads";
import { textKey } from "./text";
import type { PhoneOfferState, PhoneTarget } from "./validators";
import { phoneOnEntryOf } from "./wall";
import type { WallPlace } from "./wall";
import { loadNumberPlaces, pairedDisplay } from "./wallData";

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
  hasDisplay: boolean;
  places: ReadonlyMap<string, WallPlace>;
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

export function canUndo(entries: Entry[], offer: Doc<"phoneOffers">): boolean {
  const { state } = offer;
  if (state.kind !== "approved") return false;
  const entry = entries.find((e) => e._id === state.entryId);
  if (entry === undefined) return false;
  if (canonicalJson(phoneOnEntryOf(entry)) !== canonicalJson(state.after)) return false;
  return state.before !== null || (entry.name === offer.target.name && entry.details === undefined);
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
    return { canEdit, names, entries: [], hasDisplay: false, places: new Map() };
  }
  const [entries, display] = await Promise.all([
    entriesInOrder(ctx, householdId),
    pairedDisplay(ctx, householdId),
  ]);
  const places = await loadNumberPlaces(ctx, householdId, entries, Date.now());
  return { canEdit, names, entries, hasDisplay: display !== null, places };
}

function onDisplay(reader: OfferReader, entry: Entry | null): OnDisplay {
  if (!reader.hasDisplay) return "no_display";
  if (entry === null) return "off_wall";
  return reader.places.get(entry._id) ?? (entry.wall === undefined ? "off_wall" : "another_day");
}

function entryOf(reader: OfferReader, offer: Doc<"phoneOffers">): Entry | null {
  const { state, target } = offer;
  const id =
    state.kind === "approved"
      ? state.entryId
      : target.kind === "entry"
        ? target.entryId
        : undefined;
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
      onDisplay: onDisplay(reader, entryOf(reader, offer)),
      state,
    }),
    offer: {
      id: offer._id,
      action: actionOf(reader, offer, state),
      replaces: offer.previousPhone !== null,
    },
  };
}
