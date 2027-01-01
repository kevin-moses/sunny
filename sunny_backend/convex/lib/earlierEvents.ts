import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { sharesWords } from "./eventTitles";
import { appointmentTitle } from "./mailTypes";
import type { EarlierEvent, MailVerdict } from "./mailTypes";
import { isCancelledByMail, occurrenceDates } from "./occurrences";

interface TitledSlot {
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
  { date, time, title }: TitledSlot,
): Promise<EarlierEvent | null> {
  const deleted = await ctx.db
    .query("events")
    .withIndex("by_household_time_deleted", (q) =>
      q.eq("householdId", householdId).eq("startTime", time).gt("deletedAt", 0),
    )
    .collect();
  const event = deleted.find(
    (candidate) =>
      !isCancelledByMail(candidate) &&
      occurrenceDates(candidate, date, date).length > 0 &&
      sharesWords(candidate.title, title),
  );
  return event === undefined ? null : { title: event.title, now: null };
}

async function movedAway(
  ctx: QueryCtx,
  live: Doc<"events">[],
  { date, time, title }: TitledSlot,
): Promise<EarlierEvent | null> {
  const singles = live.filter(({ repeatDays }) => repeatDays === undefined);
  const wasThere = await Promise.all(
    singles.map(async ({ _id }) =>
      (await auditOf(ctx, _id)).some(
        ({ detail }) =>
          detail.startsOn === date &&
          detail.startTime === time &&
          sharesWords(String(detail.title), title),
      ),
    ),
  );
  const event = singles.find((_, i) => wasThere[i]);
  return event === undefined
    ? null
    : { title: event.title, now: { date: event.startsOn, time: event.startTime } };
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
