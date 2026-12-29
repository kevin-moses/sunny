import type { ChoiceQuestion, NoulQuestion } from "@typesafe-ai/sdk";
import { firstMatch } from "./firstMatch";
import { JEV_MODEL } from "./jevClient";
import type { AskJev, PhoneJevState } from "./jevClient";
import { level, oneOf, sure } from "./jevConfidence";
import type { Level } from "./jevConfidence";
import { SAFETY_FLAGS } from "./mailJudge";
import type { AppointmentKind, JevAnswers, ParsedEmail, Triaged } from "./mailTypes";
import { dialledDigits, ownWords, phoneCandidates } from "./phoneNumbers";
import type { LifeCategory, PhoneFinding, PhoneTarget } from "./validators";

export interface PhoneContact {
  target: PhoneTarget;
  category: LifeCategory;
  phone: string | null;
}

export interface PhoneReading {
  phone: string;
  contact: PhoneContact | null;
  forCalls: Level;
  changed: Level;
}

type PhoneOutcome = PhoneFinding["offer"] | "none";

interface PhoneRow {
  id: string;
  decide: (usable: PhoneReading[]) => PhoneOutcome | null;
}

const SOMEONE_ELSE = "someone_else";

export const OFFICE_NAMES: Record<AppointmentKind, string | null> = {
  doctor_visit: "Doctor's office",
  dentist: "Dentist",
  eye_doctor: "Eye doctor",
  hearing: "Hearing clinic",
  physical_therapy: "Physical therapy",
  medical_test: "Medical testing office",
  vaccine: "Vaccine clinic",
  hair: "Hair salon",
  group_activity: null,
  meal: null,
  family_visit: null,
  video_call: null,
  phone_call: null,
  meeting: null,
  home_service: null,
  other: null,
};

const CONTACT_KINDS: Record<LifeCategory, string> = {
  person: "a person",
  place: "a place",
  doctor: "a doctor",
  habit: "a habit",
  interest: "an interest",
  preference: "a preference",
  other: "another contact",
};

function hasPlainAddress(address: string): boolean {
  return /^[\x21-\x7e]+$/.test(address) && !/(?:^|[@.])xn--/i.test(address);
}

function passedSafety(answers: JevAnswers): boolean {
  return SAFETY_FLAGS.every((flag) => {
    const answer = answers[flag];
    return typeof answer === "number" && level(answer) === "no";
  });
}

export function mayOfferPhone(
  { sender }: Pick<ParsedEmail, "sender">,
  { verdict, answers }: Triaged,
): boolean {
  return (
    sender.authenticated &&
    hasPlainAddress(sender.address) &&
    verdict.kind !== "suspicious" &&
    answers !== null &&
    passedSafety(answers)
  );
}

export function appointmentOffice({ verdict }: Triaged): string | null {
  if (verdict.kind !== "appointment" || verdict.change === "cancel") return null;
  return OFFICE_NAMES[verdict.appointment.kind];
}

function describeContact({ target, category }: PhoneContact): string {
  return target.kind === "office"
    ? "The office that this appointment is with, if it is not one of the other contacts"
    : `${target.name}, ${CONTACT_KINDS[category]}`;
}

function contactLabel(at: number): string {
  return `contact_${at + 1}`;
}

export function phoneQuestions(
  phones: string[],
  contacts: PhoneContact[],
): Record<string, NoulQuestion | ChoiceQuestion> {
  const who = {
    ...Object.fromEntries(contacts.map((c, i) => [contactLabel(i), describeContact(c)])),
    [SOMEONE_ELSE]: "Anyone else, or the email does not say",
  };
  return Object.fromEntries(
    phones.flatMap((phone, i): [string, NoulQuestion | ChoiceQuestion][] => [
      [
        `who_${i + 1}`,
        {
          type: "choice",
          instructions: `Who does a person reach by calling ${phone}, according to \`email\`?`,
          criteria: who,
        },
      ],
      [
        `for_calls_${i + 1}`,
        {
          type: "noul",
          instructions: `Does \`email\` give ${phone} as a number to call?`,
          criteria: {
            true: "The number is for phone calls.",
            false: "The number is for faxes or text messages, or is a reference number.",
          },
        },
      ],
      [
        `changed_${i + 1}`,
        {
          type: "noul",
          instructions: `Does \`email\` say that ${phone} takes the place of an earlier phone number?`,
        },
      ],
    ]),
  );
}

export function phoneState(email: ParsedEmail): PhoneJevState {
  return {
    email: {
      sender_name: email.sender.name,
      sender_address: email.sender.address,
      subject: email.subject,
      body: ownWords(email.text),
    },
  };
}

function probabilityOf(answers: JevAnswers, name: string): number {
  const answer = answers[name];
  if (typeof answer !== "number") throw new Error(`Jev gave no probability for ${name}`);
  return answer;
}

export function readPhoneAnswers(
  answers: JevAnswers,
  phones: string[],
  contacts: PhoneContact[],
): PhoneReading[] {
  const labels = contacts.map((_, i) => contactLabel(i));
  return phones.map((phone, i) => {
    const pick = answers[`who_${i + 1}`];
    if (typeof pick !== "object") throw new Error(`Jev made no choice for who_${i + 1}`);
    const label = oneOf(labels, sure(pick));
    return {
      phone,
      contact: label === null ? null : (contacts[labels.indexOf(label)] ?? null),
      forCalls: level(probabilityOf(answers, `for_calls_${i + 1}`)),
      changed: level(probabilityOf(answers, `changed_${i + 1}`)),
    };
  });
}

function offerOf({ phone, contact, changed }: PhoneReading): PhoneOutcome {
  if (contact === null) return "none";
  return {
    phone,
    target: contact.target,
    previousPhone: contact.phone,
    saysChanged: changed === "yes",
  };
}

function isCurrentNumber({ phone, contact }: PhoneReading): boolean {
  return (
    contact !== null &&
    contact.phone !== null &&
    dialledDigits(contact.phone) === dialledDigits(phone)
  );
}

export const PHONE_TABLE: PhoneRow[] = [
  { id: "no-number-to-call", decide: (usable) => (usable.length === 0 ? "none" : null) },
  {
    id: "several-contacts",
    decide: (usable) => (new Set(usable.map((r) => r.contact)).size > 1 ? "none" : null),
  },
  {
    id: "one-changed-number",
    decide: (usable) => {
      const [changed, ...others] = usable.filter((r) => r.changed === "yes");
      if (changed === undefined || others.length > 0 || isCurrentNumber(changed)) return null;
      return offerOf(changed);
    },
  },
  { id: "number-they-have", decide: (usable) => (usable.some(isCurrentNumber) ? "none" : null) },
  {
    id: "one-number",
    decide: (usable) => {
      const [only, ...others] = usable;
      return only === undefined || others.length > 0 ? null : offerOf(only);
    },
  },
  { id: "several-numbers", decide: () => "none" },
];

export function decidePhone(readings: PhoneReading[]): PhoneFinding {
  const usable = readings.filter((r) => r.contact !== null && r.forCalls === "yes");
  const match = firstMatch(PHONE_TABLE, (row) => row.decide(usable));
  if (match === null) throw new Error("No phone row matched");
  return { rule: match.rule, offer: match.result === "none" ? null : match.result };
}

export async function judgePhones(
  email: ParsedEmail,
  phones: string[],
  contacts: PhoneContact[],
  ask: AskJev<PhoneJevState>,
): Promise<PhoneFinding> {
  const reply = await ask({
    model: JEV_MODEL,
    state: phoneState(email),
    questions: phoneQuestions(phones, contacts),
  });
  return decidePhone(readPhoneAnswers(reply.answers, phones, contacts));
}

export function phonesToJudge(email: ParsedEmail, triaged: Triaged): string[] {
  return mayOfferPhone(email, triaged) ? phoneCandidates(ownWords(email.text)) : [];
}
