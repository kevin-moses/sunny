import { UNKNOWN_AUTHOR } from "./agentHistory";
import type { DisplayReport, NumberProof } from "./displayFetches";
import type { WallPlace } from "./shownWall";

export type OfferPlace = WallPlace | "another_day" | "off_wall";

interface Approved {
  kind: "approved";
  by: string | null;
  stillThere: boolean;
}

export interface OfferFacts {
  name: string;
  isNewContact: boolean;
  phone: string;
  previousPhone: string | null;
  saysChanged: boolean;
  senderIsNew: boolean;
  display: DisplayReport;
  place: OfferPlace;
  newNumber: NumberProof;
  oldNumber: NumberProof;
  state:
    | { kind: "pending" }
    | Approved
    | { kind: "kept" | "undone"; by: string | null }
    | { kind: "superseded"; because: "newer_offer" | "entry_changed" };
}

const CHECK_BY_CALLING = "Not sure? Call the number you have now and ask.";
const CHECK_ON_PAPER = "Not sure? Check it against a letter or an appointment card first.";
const OFFLINE = "The display is offline.";
const NEW_SENDER = "This address was new to Sunny when the email came.";

function whyNotDrawn(place: OfferPlace): string | null {
  switch (place) {
    case "now_page":
    case "good_to_know_page":
      return null;
    case "page_not_drawn":
      return "The display cannot show the page it is on yet.";
    case "no_room":
      return "The display has no room for it today.";
    case "cannot_draw":
      return "The display cannot draw this contact's name.";
    case "another_day":
    case "off_wall":
      return "The display does not show it today.";
  }
}

function whatEmailSays({ name, isNewContact, phone, saysChanged }: OfferFacts): string {
  if (isNewContact) return `An email gives a number for a new contact, ${name}: ${phone}.`;
  return saysChanged
    ? `An email says ${name} has a new number, ${phone}.`
    : `An email gives a number for ${name}: ${phone}.`;
}

function numberNow(facts: OfferFacts): string {
  const { name, isNewContact, previousPhone, display, place, oldNumber } = facts;
  if (isNewContact) return "Sunny has no contact with that name.";
  if (previousPhone === null) return `Sunny has no number for ${name}.`;
  const has = `The number Sunny has now is ${previousPhone}.`;
  if (display.kind === "offline" && oldNumber.had) {
    return `${has} ${OFFLINE} It had this number when it last checked.`;
  }
  if (display.kind !== "up_to_date") return has;
  const notDrawn = whyNotDrawn(place);
  return notDrawn === null ? `The display shows ${previousPhone}.` : `${has} ${notDrawn}`;
}

function usingItLines({ display, place }: OfferFacts): string[] {
  return [
    ...(place === "off_wall" ? ["Using it also adds it to the numbers for the display."] : []),
    ...(display.kind === "none"
      ? ["No display is connected. One connected later can show it."]
      : []),
    ...(display.kind === "never_fetched"
      ? ["The display that is connected has not shown any phone numbers yet."]
      : []),
  ];
}

function pendingText(facts: OfferFacts): string {
  return [
    `${whatEmailSays(facts)} ${numberNow(facts)}`,
    ...usingItLines(facts),
    ...(facts.senderIsNew ? [NEW_SENDER] : []),
    facts.previousPhone === null ? CHECK_ON_PAPER : CHECK_BY_CALLING,
  ].join("\n");
}

function whereItShows(facts: OfferFacts): string {
  const { previousPhone, display, place, newNumber, oldNumber } = facts;
  if (display.kind === "none") return ". No display is connected.";
  if (display.kind === "never_fetched") return ". The display has not shown any phone numbers yet.";
  const notDrawn = whyNotDrawn(place);
  if (display.kind === "up_to_date") {
    if (notDrawn !== null) return `. ${notDrawn}`;
    return place === "now_page" ? " on the display." : " on the display, on the Good to know page.";
  }
  const isOffline = display.kind === "offline";
  if (newNumber.had) {
    return isOffline
      ? `. ${OFFLINE} It had the number when it last checked.`
      : ". The display had it when it last checked.";
  }
  if (isOffline && oldNumber.mayHaveHad) {
    return `. ${OFFLINE} It may still have had ${previousPhone} when it last checked.`;
  }
  if (notDrawn !== null) return `. ${notDrawn}`;
  return isOffline
    ? `. ${OFFLINE} It has not picked the number up yet.`
    : ". The display has not picked it up yet.";
}

function outcome(facts: OfferFacts): string | null {
  const { phone, previousPhone, state } = facts;
  switch (state.kind) {
    case "pending":
      return null;
    case "approved": {
      const who = `${state.by ?? UNKNOWN_AUTHOR} approved it.`;
      const verb = previousPhone === null ? "Added" : "Changed to";
      return state.stillThere
        ? `${verb} ${phone}${whereItShows(facts)} ${who}`
        : `${who} The number was changed again after that.`;
    }
    case "kept":
      return previousPhone === null
        ? `${state.by ?? UNKNOWN_AUTHOR} chose not to use it.`
        : `${state.by ?? UNKNOWN_AUTHOR} kept ${previousPhone}.`;
    case "undone":
      return previousPhone === null
        ? `${phone} was removed again. ${state.by ?? UNKNOWN_AUTHOR} undid it.`
        : `Changed back to ${previousPhone}. ${state.by ?? UNKNOWN_AUTHOR} undid it.`;
    case "superseded":
      return state.because === "newer_offer"
        ? "This no longer applies, because a newer email gives another number."
        : "This no longer applies, because the contact was changed after the email came.";
  }
}

export function offerText(facts: OfferFacts): string {
  const result = outcome(facts);
  return result === null ? pendingText(facts) : `${whatEmailSays(facts)}\n${result}`;
}

export function offerNotice(name: string): string {
  return `An email gives a phone number for ${name}. A caregiver decides in Chat whether to use it.`;
}
