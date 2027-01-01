import { v } from "convex/values";
import type { ObjectType } from "convex/values";
import type { Doc, Id } from "./_generated/dataModel";
import { mutation, query } from "./_generated/server";
import type { MutationCtx, QueryCtx } from "./_generated/server";
import { actorUserId, loadHousehold, requireEditor, requireReader } from "./lib/access";
import type { Actor } from "./lib/access";
import { audit } from "./lib/audit";
import { queueEventSync } from "./lib/calendarSync";
import { appError } from "./lib/errors";
import { MAX_DRIVER, MAX_EVENT_MINUTES, MAX_EVENT_PLACE, MAX_EVENT_TITLE } from "./lib/eventLimits";
import { alteredDetails, followPlan, removedAnything } from "./lib/leavePlan";
import type { ChangeSource, LeavePlan } from "./lib/leavePlan";
import { cleanDirections, requireLeaveAt } from "./lib/leaving";
import { saidStillOn } from "./lib/offCalendar";
import type { OffCalendar } from "./lib/offCalendar";
import {
  WEEK_DAYS,
  assertEventNotPast,
  datesWithoutPlan,
  eventJson,
  eventWithNext,
  householdOccurrences,
  householdWeek,
  occurrenceDates,
  occurrenceJson,
} from "./lib/occurrences";
import type {
  DatesWithoutPlan,
  EventJson,
  EventSchedule,
  EventWithNext,
  OccurrenceJson,
} from "./lib/occurrences";
import {
  dateLabel,
  daysBetween,
  isLocalDate,
  isLocalTime,
  localDate,
  localDateTime,
  localTime,
  minutes,
  partOfDay,
} from "./lib/time";
import { cleanOptional, normalizeWeekdays, oneLine, requireNonBlank } from "./lib/text";
import { todayInstances } from "./lib/today";
import { upcomingTasks } from "./lib/upcomingTasks";
import { dayPlanChanged } from "./lib/wallRefresh";

const MAX_LABEL = 80;
const MAX_VISITOR = 120;
const MAX_NOTES = 2000;
const REPEAT_DAYS_MESSAGE = "Repeat days must be weekdays 1 (Monday) to 7 (Sunday)";
const MAX_LIST_RANGE_DAYS = 92;
const DEFAULT_DURATION_MINUTES = 30;

const EVENT_FIELD_KEYS = [
  "title",
  "label",
  "startsOn",
  "startTime",
  "durationMinutes",
  "place",
  "visitorName",
  "notes",
  "repeatDays",
  "repeatUntil",
] as const;

const addEventFields = {
  title: v.string(),
  onDate: v.string(),
  startTime: v.string(),
  durationMinutes: v.optional(v.number()),
  place: v.optional(v.string()),
  notes: v.optional(v.string()),
  visitorName: v.optional(v.string()),
  label: v.optional(v.string()),
  leaveAt: v.optional(v.string()),
  driver: v.optional(v.string()),
  directions: v.optional(v.array(v.string())),
  repeatDays: v.optional(v.array(v.number())),
  repeatUntil: v.optional(v.string()),
};

export type AddEventArgs = ObjectType<typeof addEventFields>;

export const eventChanges = v.object({
  title: v.optional(v.string()),
  label: v.optional(v.union(v.null(), v.string())),
  onDate: v.optional(v.string()),
  startTime: v.optional(v.string()),
  durationMinutes: v.optional(v.union(v.null(), v.number())),
  place: v.optional(v.union(v.null(), v.string())),
  notes: v.optional(v.union(v.null(), v.string())),
  visitorName: v.optional(v.union(v.null(), v.string())),
  leaveAt: v.optional(v.union(v.null(), v.string())),
  driver: v.optional(v.union(v.null(), v.string())),
  directions: v.optional(v.union(v.null(), v.array(v.string()))),
  repeatDays: v.optional(v.union(v.null(), v.array(v.number()))),
  repeatUntil: v.optional(v.union(v.null(), v.string())),
  stillOn: v.optional(v.object({ dates: v.array(v.string()), later: v.boolean() })),
});

export type EventChanges = ObjectType<typeof eventChanges.fields>;

interface EventFields {
  title: string;
  label: string | undefined;
  startsOn: string;
  startTime: string;
  durationMinutes: number | undefined;
  place: string | undefined;
  visitorName: string | undefined;
  notes: string | undefined;
  leaveAt: string | undefined;
  driver: string | undefined;
  directions: string[] | undefined;
  repeatDays: number[] | undefined;
  repeatUntil: string | undefined;
}

function cleanDriver(driver: string | undefined): string | undefined {
  return cleanOptional(oneLine(driver ?? ""), MAX_DRIVER, "Driver");
}

function normalizeFields(raw: EventFields): EventFields {
  const title = requireNonBlank(raw.title, "Title");
  if (title.length > MAX_EVENT_TITLE)
    throw appError("invalid", `Title is too long (${MAX_EVENT_TITLE} at most)`);
  if (!isLocalDate(raw.startsOn)) throw appError("invalid", "Date must be YYYY-MM-DD");
  if (!isLocalTime(raw.startTime)) throw appError("invalid", "Start time must be HH:MM");
  const duration = raw.durationMinutes;
  if (
    duration !== undefined &&
    (!Number.isInteger(duration) || duration < 1 || duration > MAX_EVENT_MINUTES)
  ) {
    throw appError("invalid", `Duration must be 1 to ${MAX_EVENT_MINUTES} minutes`);
  }
  if (raw.repeatDays?.length === 0) {
    throw appError("invalid", REPEAT_DAYS_MESSAGE);
  }
  const repeatDays = raw.repeatDays && normalizeWeekdays(raw.repeatDays, REPEAT_DAYS_MESSAGE);
  const repeatUntil = raw.repeatUntil;
  if (repeatUntil !== undefined) {
    if (!isLocalDate(repeatUntil)) throw appError("invalid", "Repeat end must be YYYY-MM-DD");
    if (repeatDays === undefined) throw appError("invalid", "A repeat end needs repeat days");
    if (repeatUntil < raw.startsOn) {
      throw appError("invalid", "The repeat end cannot be before the start date");
    }
  }
  return {
    title,
    label: cleanOptional(raw.label, MAX_LABEL, "Label"),
    startsOn: raw.startsOn,
    startTime: raw.startTime,
    durationMinutes: duration,
    place: cleanOptional(raw.place, MAX_EVENT_PLACE, "Place"),
    visitorName: cleanOptional(raw.visitorName, MAX_VISITOR, "Visitor name"),
    notes: cleanOptional(raw.notes, MAX_NOTES, "Notes"),
    leaveAt: requireLeaveAt(raw.leaveAt, raw.startTime),
    driver: cleanDriver(raw.driver),
    directions: cleanDirections(raw.directions),
    repeatDays,
    repeatUntil,
  };
}

async function loadLiveEvent(
  ctx: QueryCtx,
  householdId: Id<"households">,
  eventId: Id<"events">,
): Promise<Doc<"events">> {
  const event = await ctx.db.get(eventId);
  if (!event || event.householdId !== householdId || event.deletedAt !== undefined) {
    throw appError("not_found", "Event not found");
  }
  return event;
}

async function auditEvent(
  ctx: MutationCtx,
  actor: Actor,
  action: string,
  event: Doc<"events">,
  detail: { removedPlan?: LeavePlan; offCalendar?: OffCalendar | null } = {},
): Promise<void> {
  await audit(ctx, {
    householdId: event.householdId,
    actor,
    action,
    entity: "event",
    entityId: event._id,
    detail: {
      title: event.title,
      startsOn: event.startsOn,
      startTime: event.startTime,
      createdVia: event.createdVia,
      ...detail,
    },
  });
}

export async function addEventCore(
  ctx: MutationCtx,
  actor: Actor,
  householdId: Id<"households">,
  args: AddEventArgs,
  now: number,
): Promise<EventWithNext> {
  const household = await loadHousehold(ctx, householdId);
  const fields = normalizeFields({
    title: args.title,
    label: args.label,
    startsOn: args.onDate,
    startTime: args.startTime,
    durationMinutes: args.durationMinutes,
    place: args.place,
    visitorName: args.visitorName,
    notes: args.notes,
    leaveAt: args.leaveAt,
    driver: args.driver,
    directions: args.directions,
    repeatDays: args.repeatDays,
    repeatUntil: args.repeatUntil,
  });
  assertEventNotPast(fields, household.timezone, now);
  const id = await ctx.db.insert("events", {
    householdId,
    ...fields,
    createdVia: actor.kind,
    createdBy: actorUserId(actor),
  });
  const event = (await ctx.db.get(id))!;
  await auditEvent(ctx, actor, "insert", event);
  await queueEventSync(ctx, id);
  await dayPlanChanged(ctx, actor, householdId);
  return eventWithNext(event, household.timezone, now);
}

interface UpdatedEvent extends EventWithNext {
  removedPlan: LeavePlan;
  withoutPlan: DatesWithoutPlan;
}

function offCalendarSaidOn(
  { offCalendar }: Doc<"events">,
  schedule: EventSchedule,
  stillOn: NonNullable<EventChanges["stillOn"]>,
): OffCalendar | undefined {
  for (const date of stillOn.dates) {
    if (!isLocalDate(date) || occurrenceDates(schedule, date, date).length === 0) {
      throw appError("invalid", `The event is not on ${date}`);
    }
  }
  return offCalendar?.startTime === schedule.startTime
    ? saidStillOn(offCalendar, stillOn)
    : offCalendar;
}

export async function updateEventCore(
  ctx: MutationCtx,
  actor: Actor,
  householdId: Id<"households">,
  eventId: Id<"events">,
  changes: EventChanges,
  now: number,
  source: ChangeSource = "caregiver",
): Promise<UpdatedEvent> {
  const household = await loadHousehold(ctx, householdId);
  const current = await loadLiveEvent(ctx, householdId, eventId);
  const pick = <T>(change: T | null | undefined, existing: T | undefined): T | undefined =>
    change === undefined ? existing : (change ?? undefined);
  const appointment = {
    title: changes.title ?? current.title,
    startsOn: changes.onDate ?? current.startsOn,
    startTime: changes.startTime ?? current.startTime,
    place: pick(changes.place, current.place),
  };
  const { plan, removed } = followPlan(
    current,
    changes,
    alteredDetails(current, appointment),
    source,
  );
  const fields = normalizeFields({
    ...appointment,
    leaveAt: plan.leaveAt,
    driver: plan.driver,
    directions: plan.directions,
    label: pick(changes.label, current.label),
    durationMinutes: pick(changes.durationMinutes, current.durationMinutes),
    visitorName: pick(changes.visitorName, current.visitorName),
    notes: pick(changes.notes, current.notes),
    repeatDays: pick(changes.repeatDays, current.repeatDays),
    repeatUntil: pick(changes.repeatUntil, current.repeatUntil),
  });
  const reschedules = [
    changes.onDate,
    changes.startTime,
    changes.repeatDays,
    changes.repeatUntil,
  ].some((c) => c !== undefined);
  if (reschedules) assertEventNotPast(fields, household.timezone, now);
  const kept = source === "entry_gone" ? undefined : current.offCalendar;
  const offCalendar =
    changes.stillOn === undefined ? kept : offCalendarSaidOn(current, fields, changes.stillOn);
  await ctx.db.patch(eventId, { ...fields, offCalendar });
  const event = (await ctx.db.get(eventId))!;
  await auditEvent(ctx, actor, "update", event, {
    ...(removedAnything(removed) ? { removedPlan: removed } : {}),
    ...(changes.stillOn === undefined ? {} : { offCalendar: offCalendar ?? null }),
  });
  if (EVENT_FIELD_KEYS.some((k) => JSON.stringify(current[k]) !== JSON.stringify(event[k]))) {
    await queueEventSync(ctx, eventId);
    await dayPlanChanged(ctx, actor, householdId);
  }
  return {
    ...eventWithNext(event, household.timezone, now),
    removedPlan: removed,
    withoutPlan: datesWithoutPlan(event, localDate(now, household.timezone)),
  };
}

export async function setOffCalendarCore(
  ctx: MutationCtx,
  actor: Actor,
  event: Doc<"events">,
  offCalendar: OffCalendar | undefined,
): Promise<void> {
  await ctx.db.patch(event._id, { offCalendar });
  await auditEvent(ctx, actor, "update", event, { offCalendar: offCalendar ?? null });
}

export async function cancelEventCore(
  ctx: MutationCtx,
  actor: Actor,
  householdId: Id<"households">,
  eventId: Id<"events">,
  now: number,
  cancelledByMail?: Id<"mailItems">,
): Promise<EventJson> {
  await loadLiveEvent(ctx, householdId, eventId);
  await ctx.db.patch(eventId, { deletedAt: now, cancelledByMail });
  const event = (await ctx.db.get(eventId))!;
  await auditEvent(ctx, actor, "cancel", event);
  await queueEventSync(ctx, eventId);
  await dayPlanChanged(ctx, actor, householdId);
  return eventJson(event);
}

export async function listOccurrencesCore(
  ctx: QueryCtx,
  householdId: Id<"households">,
  from: string,
  to: string,
): Promise<OccurrenceJson[]> {
  if (!isLocalDate(from) || !isLocalDate(to)) throw appError("invalid", "Dates must be YYYY-MM-DD");
  if (to < from || daysBetween(from, to) > MAX_LIST_RANGE_DAYS) {
    throw appError("invalid", "Date range must be 0 to 92 days");
  }
  const household = await loadHousehold(ctx, householdId);
  const occurrences = await householdOccurrences(ctx, householdId, household.timezone, from, to);
  return occurrences.map(occurrenceJson);
}

export const addEvent = mutation({
  args: { householdId: v.id("households"), ...addEventFields },
  handler: async (ctx, { householdId, ...args }) => {
    const actor = await requireEditor(ctx, householdId);
    return await addEventCore(ctx, actor, householdId, args, Date.now());
  },
});

export const updateEvent = mutation({
  args: { householdId: v.id("households"), eventId: v.id("events"), changes: eventChanges },
  handler: async (ctx, { householdId, eventId, changes }) => {
    const actor = await requireEditor(ctx, householdId);
    return await updateEventCore(ctx, actor, householdId, eventId, changes, Date.now());
  },
});

export const cancelEvent = mutation({
  args: { householdId: v.id("households"), eventId: v.id("events") },
  handler: async (ctx, { householdId, eventId }) => {
    const actor = await requireEditor(ctx, householdId);
    return await cancelEventCore(ctx, actor, householdId, eventId, Date.now());
  },
});

export const listEvents = query({
  args: { householdId: v.id("households"), from: v.string(), to: v.string() },
  handler: async (ctx, { householdId, from, to }) => {
    await requireReader(ctx, householdId);
    return await listOccurrencesCore(ctx, householdId, from, to);
  },
});

export const dayView = query({
  args: { householdId: v.id("households"), minute: v.optional(v.number()) },
  handler: async (ctx, { householdId }) => {
    const actor = await requireReader(ctx, householdId);
    const now = Date.now();
    const { household, today, weekday, week } = await householdWeek(ctx, householdId, now);
    const timezone = household.timezone;
    const nextUp = week.find(
      (o) => (o.endsAt ?? o.startsAt + minutes(DEFAULT_DURATION_MINUTES)) > now,
    );
    return {
      seniorPreferredName: household.seniorPreferredName,
      timezone,
      localNow: localDateTime(now, timezone),
      localDate: today,
      weekday,
      dateLabel: dateLabel(today),
      header: `${weekday} ${partOfDay(localTime(now, timezone))}`,
      tasks: await todayInstances(ctx, householdId, now, actor),
      upcomingTasks:
        actor.kind === "caregiver"
          ? await upcomingTasks(ctx, householdId, today, WEEK_DAYS - 1)
          : [],
      eventsToday: week.filter((o) => o.localDate === today).map(occurrenceJson),
      nextUp: nextUp ? occurrenceJson(nextUp) : null,
      upcoming: week.filter((o) => o.localDate > today).map(occurrenceJson),
    };
  },
});
