import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import type { EventChanges } from "../calendar";
import { listTasksCore } from "../tasks";
import type { TaskChanges } from "../tasks";
import { EDITOR_ROLES, householdCaregivers } from "./access";
import { appError } from "./errors";
import { numbersSaid, phoneKeysIn, unknownNumber } from "./numbersSaid";
import type { UnknownNumber } from "./numbersSaid";
import { liveEvents } from "./occurrences";
import { phoneKey } from "./phoneRuns";
import { entriesInOrder } from "./profileReads";
import { DAY_MS } from "./time";
import type { ToolContext } from "./toolInput";

export interface NumbersToStore {
  phone?: string;
  texts: (string | undefined)[];
  alreadyStored?: string[];
}

type TaskTexts = Pick<
  TaskChanges,
  | "title"
  | "displayLabel"
  | "spokenPrompt"
  | "screenSentence"
  | "pillDescription"
  | "checklistItems"
>;

type EventTexts = Pick<
  EventChanges,
  "title" | "label" | "visitorName" | "place" | "driver" | "directions" | "notes"
>;

function present(texts: readonly (string | null | undefined)[]): string[] {
  return texts.filter((text) => typeof text === "string");
}

export function taskTexts(task: TaskTexts): string[] {
  const { title, displayLabel, spokenPrompt, screenSentence, pillDescription, checklistItems } =
    task;
  return present([
    title,
    displayLabel,
    spokenPrompt,
    screenSentence,
    pillDescription,
    ...(checklistItems ?? []),
  ]);
}

export function eventTexts(event: EventTexts): string[] {
  const { title, label, visitorName, place, driver, directions, notes } = event;
  return present([title, label, visitorName, place, driver, ...(directions ?? []), notes]);
}

async function recentMessages(
  ctx: MutationCtx,
  { householdId, actor, now }: ToolContext,
): Promise<string[]> {
  const editors = new Set(
    (await householdCaregivers(ctx, householdId))
      .filter((member) => EDITOR_ROLES.includes(member.role))
      .map((member) => member.userId),
  );
  const recent = await ctx.db
    .query("agentRequests")
    .withIndex("by_household", (q) =>
      q.eq("householdId", householdId).gte("_creationTime", now - DAY_MS),
    )
    .collect();
  const current = actor.requestId === undefined ? null : await ctx.db.get(actor.requestId);
  return [...recent, ...(current === null ? [] : [current])]
    .filter((request: Doc<"agentRequests">) => editors.has(request.requestedBy))
    .map((request) => request.message);
}

async function storedNumbers(ctx: MutationCtx, householdId: Id<"households">): Promise<string[]> {
  const [entries, events, tasks] = await Promise.all([
    entriesInOrder(ctx, householdId),
    liveEvents(ctx, householdId),
    listTasksCore(ctx, householdId),
  ]);
  return [
    ...entries.flatMap(({ phone }) => (phone === undefined ? [] : [phoneKey(phone)])),
    ...[
      ...entries.map(({ name, details, phone }) => present([name, details, phone])),
      ...events.map(eventTexts),
      ...tasks.filter((task) => task.createdByKind === "caregiver").map(taskTexts),
    ].flatMap(phoneKeysIn),
  ];
}

async function knownNumbers(
  ctx: MutationCtx,
  toolCtx: ToolContext,
  alreadyStored: string[],
): Promise<Set<string>> {
  const [messages, stored] = await Promise.all([
    recentMessages(ctx, toolCtx),
    storedNumbers(ctx, toolCtx.householdId),
  ]);
  return new Set([...messages.flatMap(numbersSaid), ...phoneKeysIn(alreadyStored), ...stored]);
}

function whatToType({ number, extension }: UnknownNumber): string {
  if (extension === null) {
    return `Nothing was stored, because no caregiver wrote ${number} in this chat in the last 24 hours and it is not in the profile, an event or a task. A number from a remembered fact, an email or the senior does not count. Ask the caregiver to type the whole number here, with the area code, for example 212-555-0100, or 212-555-0100 ext 12 if it has an extension.`;
  }
  return `Nothing was stored, because a caregiver wrote ${number} but not extension ${extension}. If it is an extension, ask the caregiver to type the whole number here as "${number} ext ${extension}". If it is a menu choice, store ${number} alone and put "press ${extension}" in the text.`;
}

function unknownPhone(phone: string, known: ReadonlySet<string>): UnknownNumber | null {
  if (known.has(phoneKey(phone))) return null;
  const unknown = unknownNumber([phone], known);
  return unknown ?? { number: phone, extension: null };
}

export async function requireCaregiverNumbers(
  ctx: MutationCtx,
  toolCtx: ToolContext,
  { phone, texts, alreadyStored }: NumbersToStore,
): Promise<void> {
  const written = present(texts);
  if (phone === undefined && phoneKeysIn(written).length === 0) return;
  const known = await knownNumbers(ctx, toolCtx, alreadyStored ?? []);
  const unknown =
    (phone === undefined ? null : unknownPhone(phone, known)) ?? unknownNumber(written, known);
  if (unknown !== null) throw appError("invalid", whatToType(unknown));
}
