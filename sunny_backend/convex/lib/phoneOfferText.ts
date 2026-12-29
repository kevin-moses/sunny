import { UNKNOWN_AUTHOR } from "./agentHistory";
import type { WallPlace } from "./wall";

export type OnDisplay = WallPlace | "another_day" | "off_wall" | "no_display";

export interface OfferFacts {
  name: string;
  isNewContact: boolean;
  phone: string;
  previousPhone: string | null;
  saysChanged: boolean;
  senderIsNew: boolean;
  onDisplay: OnDisplay;
  state:
    | { kind: "pending" }
    | { kind: "approved"; by: string | null; stillThere: boolean }
    | { kind: "kept" | "undone"; by: string | null }
    | { kind: "superseded"; because: "newer_offer" | "entry_changed" };
}

const CHECK_BY_CALLING = "Not sure? Call the number you have now and ask.";
const CHECK_ON_PAPER = "Not sure? Check it against a letter or an appointment card first.";
const NEW_SENDER = "This address was new to Sunny when the email came.";

function isDrawn(place: OnDisplay): boolean {
  return place === "now_page" || place === "good_to_know_page";
}

function whatEmailSays({ name, isNewContact, phone, saysChanged }: OfferFacts): string {
  if (isNewContact) return `An email gives a number for a new contact, ${name}: ${phone}.`;
  return saysChanged
    ? `An email says ${name} has a new number, ${phone}.`
    : `An email gives a number for ${name}: ${phone}.`;
}

function numberNow({ name, isNewContact, previousPhone, onDisplay }: OfferFacts): string {
  if (isNewContact) return "Sunny has no contact with that name.";
  if (previousPhone === null) return `Sunny has no number for ${name}.`;
  if (isDrawn(onDisplay)) return `The display shows ${previousPhone}.`;
  if (onDisplay === "no_display") return `The number Sunny has now is ${previousPhone}.`;
  return `The number Sunny has now is ${previousPhone}, and the display does not show it today.`;
}

function usingItLine(place: OnDisplay): string[] {
  if (place === "off_wall") return ["Using it also puts it on the display."];
  if (place === "no_display") return ["No display is connected. One connected later can show it."];
  return [];
}

function pendingText(facts: OfferFacts): string {
  return [
    `${whatEmailSays(facts)} ${numberNow(facts)}`,
    ...usingItLine(facts.onDisplay),
    ...(facts.senderIsNew ? [NEW_SENDER] : []),
    facts.previousPhone === null ? CHECK_ON_PAPER : CHECK_BY_CALLING,
  ].join("\n");
}

function whereItShows(place: OnDisplay): string {
  switch (place) {
    case "now_page":
      return " on the display.";
    case "good_to_know_page":
      return " on the display, on the Good to know page.";
    case "no_room":
      return ". The display has no room for it today.";
    case "another_day":
    case "off_wall":
      return ". The display does not show it today.";
    case "no_display":
      return ". No display is connected.";
  }
}

function outcome({ phone, previousPhone, onDisplay, state }: OfferFacts): string | null {
  switch (state.kind) {
    case "pending":
      return null;
    case "approved": {
      const who = `${state.by ?? UNKNOWN_AUTHOR} approved it.`;
      const verb = previousPhone === null ? "Added" : "Changed to";
      return state.stillThere
        ? `${verb} ${phone}${whereItShows(onDisplay)} ${who}`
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
