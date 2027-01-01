import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { sharesWords } from "./eventTitles";
import { appointmentTitle } from "./mailTypes";
import type { EarlierEvent, MailVerdict } from "./mailTypes";
import { occurrenceDates } from "./occurrences";

interface Slot {
  date: string;
  time: string;
  title: string;
}

async function auditOf(ctx: QueryCtx, eventId: Id<"events">): Promise<Doc<"auditLog">[]> {
  return await ctx.db
    .query("auditLog")
    .withIndex("by_entity", (q) => q.eq("entity", "event").eq("entityId", eventId))
    .collect();
}

async function takenOff(
  ctx: QueryCtx,
  householdId: Id<"households">,
  { date, time, title }: Slot,
): Promise<EarlierEvent | null> {
  const deleted = await ctx.db
    .query("events")
    .withIndex("by_household_deleted", (q) => q.eq("householdId", householdId).gt("deletedAt", 0))
    .collect();
  const there = deleted.filter(
    (event) =>
      event.startTime === time &&
      occurrenceDates(event, date, date).length > 0 &&
      sharesWords(event.title, title),
  );
  for (const event of there) {
    const cancelled = (await auditOf(ctx, event._id)).findLast(({ action }) => action === "cancel");
    if (cancelled?.detail.mailItemId === undefined) return { title: event.title, now: null };
  }
  return null;
}

async function movedAway(
  ctx: QueryCtx,
  live: Doc<"events">[],
  { date, time, title }: Slot,
): Promise<EarlierEvent | null> {
  for (const event of live.filter(({ repeatDays }) => repeatDays === undefined)) {
    const wasThere = (await auditOf(ctx, event._id)).some(
      ({ detail }) =>
        detail.startsOn === date &&
        detail.startTime === time &&
        sharesWords(String(detail.title), title),
    );
    if (wasThere) {
      return { title: event.title, now: { date: event.startsOn, time: event.startTime } };
    }
  }
  return null;
}

export async function earlierEvent(
  ctx: QueryCtx,
  householdId: Id<"households">,
  verdict: MailVerdict,
  live: Doc<"events">[],
): Promise<EarlierEvent | null> {
  if (verdict.kind !== "appointment" || verdict.change !== "new") return null;
  const { kind, date, time } = verdict.appointment;
  const slot = { date, time, title: appointmentTitle(kind, time) };
  return (await takenOff(ctx, householdId, slot)) ?? (await movedAway(ctx, live, slot));
}
