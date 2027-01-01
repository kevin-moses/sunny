import { expect, vi } from "vitest";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { gmailMocks } from "./googleMocks.helpers";
import { isJsonObject, parseJsonObject } from "./lib/http";
import { liveEvents } from "./lib/occurrences";
import { MINUTE_MS } from "./lib/time";
import { NOW } from "./lib/mailFixtures.helpers";
import {
  ANTHROPIC_URL,
  DEFAULT_SUMMARY,
  JEV_URL,
  item,
  jevReply,
  rawEmail,
  receive,
  rows,
  summaryReply,
} from "./mailMocks.helpers";
import type { JevSays, MailHousehold, RawEmail } from "./mailMocks.helpers";
import { runTool } from "./testing.helpers";

export const PLATFORM = "clinicplatform.example";
export const PT_SENDER = {
  name: "Riverside Physical Therapy",
  address: `no-reply@${PLATFORM}`,
  authenticated: true,
};
const PT_CLINIC = `${PT_SENDER.name} <${PT_SENDER.address}>`;
export const PT_VISIT = { date: "2026-12-10", time: "14:15" };
export const THURSDAY = { date: "2026-12-17", time: "14:15" };
export const PAST = { date: "2026-11-10", time: "09:00" };
export const FILE_URL = `https://app.${PLATFORM}/visits/1/v1.ics?token=abc`;

const PLATFORM_FLAGS = { name_mismatch: 0.72, discourages_checking: 0.35, asks_question: 0.9 };

export function confirms(when = PT_VISIT, says: JevSays = {}): JevSays {
  return {
    yes: ["confirms_appointment"],
    kind: "physical_therapy",
    when,
    ...says,
    probabilities: { ...PLATFORM_FLAGS, ...says.probabilities },
  };
}

export const UNDATED_CANCELLATION: JevSays = {
  yes: ["appointment_cancelled"],
  kind: "physical_therapy",
  probabilities: PLATFORM_FLAGS,
};

export function undatedMoveTo(when: typeof PT_VISIT): JevSays {
  return { ...UNDATED_CANCELLATION, yes: ["appointment_moved"], when };
}

export function cancels(before: JevSays["before"] = PT_VISIT): JevSays {
  return {
    yes: ["appointment_cancelled"],
    kind: "physical_therapy",
    before,
    probabilities: PLATFORM_FLAGS,
  };
}

export function moves(before: JevSays["before"], when: JevSays["when"]): JevSays {
  return {
    yes: ["appointment_moved"],
    kind: "physical_therapy",
    before,
    when,
    probabilities: PLATFORM_FLAGS,
  };
}

interface Written {
  email: RawEmail;
  says: JevSays;
}

export interface Inbox {
  h: MailHousehold;
  written: Map<string, Written>;
  requested: string[];
}

function subjectOf(init: RequestInit | undefined): string {
  const state = parseJsonObject(String(init?.body))?.state;
  const email = isJsonObject(state) ? state.email : null;
  return isJsonObject(email) ? String(email.subject) : "";
}

export function openInbox(
  h: MailHousehold,
  file: (url: string) => Promise<Response> = async () => new Response(null, { status: 404 }),
): Inbox {
  const inbox: Inbox = { h, written: new Map(), requested: [] };
  vi.stubEnv("TYPESAFE_API_KEY", "test-key");
  vi.stubEnv("ANTHROPIC_API_KEY", "test-key");
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      if (url === ANTHROPIC_URL) return await summaryReply(DEFAULT_SUMMARY, init);
      if (url === JEV_URL) return jevReply(inbox.written.get(subjectOf(init))!.says, init);
      inbox.requested.push(url);
      return await file(url);
    }),
  );
  return inbox;
}

function serveMessages({ written }: Inbox): void {
  gmailMocks.getMessage.mockImplementation(async (_: string, id: string) => {
    const found = written.get(id);
    return found === undefined ? null : rawEmail(found.email);
  });
}

export async function run({ h }: Inbox, itemId: Id<"mailItems">): Promise<Doc<"mailItems">> {
  await h.t.action(internal.mailTriage.triage, { itemId });
  return await item(h, itemId);
}

export async function arrive(
  inbox: Inbox,
  id: string,
  says: JevSays,
  email: Partial<RawEmail> = {},
): Promise<Id<"mailItems">> {
  const received = inbox.written.size;
  inbox.written.set(id, {
    says,
    email: {
      id,
      subject: id,
      from: PT_CLINIC,
      text: "About your visit.",
      receivedAt: NOW - (60 - received) * MINUTE_MS,
      ...email,
    },
  });
  const itemId = await receive(inbox.h, inbox.written.get(id)!.email);
  serveMessages(inbox);
  return itemId;
}

export async function readBefore(
  inbox: Inbox,
  id: string,
  says: JevSays,
  verdict: "suspicious" | "needs_decision",
  email: Partial<RawEmail> = {},
): Promise<Doc<"mailItems">> {
  const itemId = await arrive(inbox, id, says, email);
  const { receivedAt } = inbox.written.get(id)!.email;
  await inbox.h.t.run(
    async (ctx) =>
      await ctx.db.patch(itemId, {
        state: "done",
        attempt: 1,
        leaseUntil: undefined,
        jobId: undefined,
        sender: PT_SENDER,
        subject: id,
        receivedAt,
        verdict,
        rule: verdict.replace("_", "-"),
        effects: [
          {
            kind: "escalated",
            reason: verdict === "suspicious" ? "impersonation" : "other",
            pushed: true,
          },
        ],
        settledAt: receivedAt,
        escalatedAt: receivedAt,
      }),
  );
  return await item(inbox.h, itemId);
}

export async function read(
  inbox: Inbox,
  id: string,
  says: JevSays,
  email: Partial<RawEmail> = {},
): Promise<Doc<"mailItems">> {
  return await run(inbox, await arrive(inbox, id, says, email));
}

export async function useTool(
  h: MailHousehold,
  name: string,
  input: Record<string, unknown>,
): Promise<Record<string, unknown>> {
  const { text, isError } = await runTool(h.t, h.householdId, name, input);
  if (isError) throw new Error(text);
  return parseJsonObject(text)!;
}

export async function trust(
  { h }: Inbox,
  mailItemId: Id<"mailItems">,
): Promise<Record<string, unknown>> {
  return await useTool(h, "trust_sender", { mail_item_id: mailItemId });
}

export async function queued({ h }: Inbox): Promise<Doc<"mailItems">[]> {
  return (await rows(h, "mailItems")).filter(({ state }) => state === "queued");
}

export async function readQueueInOrder(inbox: Inbox): Promise<string[]> {
  const order: string[] = [];
  for (;;) {
    const [next, ...others] = await queued(inbox);
    if (next === undefined) return order;
    expect(others).toEqual([]);
    order.push(next.gmailId);
    await run(inbox, next._id);
  }
}

export async function calendar({ h }: Inbox): Promise<string[]> {
  const live = await h.t.run(async (ctx) => await liveEvents(ctx, h.householdId));
  return live.map(({ title, startsOn, startTime }) => `${title} ${startsOn} ${startTime}`).sort();
}
