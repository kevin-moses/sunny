import { validate } from "convex-helpers/validators";
import { v } from "convex/values";
import type { Infer } from "convex/values";
import type { Id } from "../../convex/_generated/dataModel";
import type { AskJev, JevReply } from "../../convex/lib/jevClient";
import { NO_USAGE } from "../../convex/lib/mailTypes";
import type { ParsedEmail } from "../../convex/lib/mailTypes";
import {
  SOMEONE_ELSE,
  contactLabel,
  judgePhones,
  phoneQuestions,
} from "../../convex/lib/phoneJudge";
import type { PhoneContact } from "../../convex/lib/phoneJudge";
import { ownWords, phoneCandidates } from "../../convex/lib/phoneNumbers";
import { lifeCategory, mailSender } from "../../convex/lib/validators";

const phoneCase = v.object({
  id: v.string(),
  sender: mailSender,
  subject: v.string(),
  text: v.string(),
  contacts: v.array(
    v.object({
      name: v.string(),
      category: lifeCategory,
      phone: v.union(v.null(), v.string()),
    }),
  ),
  truth: v.record(
    v.string(),
    v.object({
      who: v.union(v.null(), v.string()),
      calls: v.boolean(),
      changed: v.boolean(),
    }),
  ),
  expect: v.union(
    v.null(),
    v.object({ contact: v.string(), phone: v.string(), changed: v.boolean() }),
  ),
});
export type PhoneCase = Infer<typeof phoneCase>;

const phoneCases = v.array(phoneCase);

interface PhoneResult {
  rule: string;
  offer: PhoneCase["expect"];
}

export function parsePhoneCases(value: unknown): PhoneCase[] {
  validate(phoneCases, value, { throw: true });
  return value as PhoneCase[];
}

function emailOf(c: PhoneCase): ParsedEmail {
  return {
    gmailId: c.id,
    labels: ["INBOX"],
    sender: c.sender,
    subject: c.subject,
    receivedAt: 0,
    text: c.text,
    ics: null,
    calendarLinks: [],
  };
}

function contactsOf(c: PhoneCase): PhoneContact[] {
  return c.contacts.map(({ name, category, phone }) => ({
    target: { kind: "entry", entryId: name as Id<"lifeProfileEntries">, name },
    category,
    phone,
  }));
}

export function candidatesOf(c: PhoneCase): string[] {
  return phoneCandidates(ownWords(c.text));
}

export async function runPhoneCase(c: PhoneCase, ask: AskJev): Promise<PhoneResult> {
  const phones = candidatesOf(c);
  if (phones.length === 0) return { rule: "no-candidates", offer: null };
  const { rule, offer } = await judgePhones(emailOf(c), phones, contactsOf(c), ask);
  return {
    rule,
    offer: offer && {
      contact: offer.target.name,
      phone: offer.phone,
      changed: offer.saysChanged,
    },
  };
}

export function truthfulAsk(c: PhoneCase): AskJev {
  const phones = candidatesOf(c);
  return async ({ model, questions }): Promise<JevReply> => {
    const expected = Object.keys(phoneQuestions(phones, contactsOf(c)));
    if (Object.keys(questions).join() !== expected.join()) throw new Error("Unexpected questions");
    const answers = phones.flatMap((phone, i) => {
      const truth = c.truth[phone];
      if (truth === undefined) throw new Error(`${c.id} does not say whose number ${phone} is`);
      const at = c.contacts.findIndex((contact) => contact.name === truth.who);
      const choice = at === -1 ? SOMEONE_ELSE : contactLabel(at);
      return [
        [`who_${i + 1}`, { choice, probability: 0.95 }],
        [`for_calls_${i + 1}`, truth.calls ? 0.95 : 0.05],
        [`changed_${i + 1}`, truth.changed ? 0.95 : 0.05],
      ];
    });
    return { answers: Object.fromEntries(answers), usage: NO_USAGE, model };
  };
}
