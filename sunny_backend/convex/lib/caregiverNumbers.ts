import type { Doc } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { EDITOR_ROLES, householdCaregivers } from "./access";
import { appError } from "./errors";
import { numbersSaid, phonesInText, unknownPhone } from "./numbersSaid";
import { phoneKey } from "./phoneRuns";
import { entriesInOrder } from "./profileReads";
import { oneLine } from "./text";
import { DAY_MS } from "./time";
import type { ToolContext } from "./toolInput";

export interface NumbersToStore {
  phone?: string;
  texts: string[];
  alreadyShown: string[];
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

async function knownNumbers(
  ctx: MutationCtx,
  toolCtx: ToolContext,
  alreadyShown: string[],
): Promise<Set<string>> {
  const entries = await entriesInOrder(ctx, toolCtx.householdId);
  const written = [...(await recentMessages(ctx, toolCtx)), ...alreadyShown];
  return new Set([
    ...written.flatMap(numbersSaid),
    ...entries.flatMap(({ phone }) => (phone === undefined ? [] : [phoneKey(phone)])),
  ]);
}

export async function requireCaregiverNumbers(
  ctx: MutationCtx,
  toolCtx: ToolContext,
  { phone, alreadyShown, ...numbers }: NumbersToStore,
): Promise<void> {
  const texts = numbers.texts.map(oneLine);
  if (phone === undefined && texts.every((text) => phonesInText(text).length === 0)) return;
  const known = await knownNumbers(ctx, toolCtx, alreadyShown);
  const unknown =
    phone !== undefined && !known.has(phoneKey(phone))
      ? phone
      : (texts.map((text) => unknownPhone(text, known)).find((found) => found !== null) ?? null);
  if (unknown === null) return;
  throw appError(
    "invalid",
    `Nothing was stored, because no caregiver wrote ${unknown} in this chat in the last 24 hours and no profile entry has it as its phone. A number from a remembered fact, an email or the senior does not count. Ask the caregiver to type the whole number here, with any extension.`,
  );
}
