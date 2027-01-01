import { HOUR, RateLimiter } from "@convex-dev/rate-limiter";
import { components } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { addEventCore, cancelEventCore } from "../calendar";
import type { Actor, AgentActor } from "./access";
import { postMail } from "./chatPosts";
import { insertNotification, pushToCaregivers } from "./delivery";
import { linkOf } from "./mailFacts";
import { icsKey, isSlotKey, linkDomain } from "./mailLinks";
import { appointmentTitle } from "./mailTypes";
import type { MailEffect, PolicyFacts } from "./mailTypes";
import { followOutsideChange } from "./movedEvent";
import type { MailEffectRecord } from "./validators";
import { refreshWall } from "./wallRefresh";

export const MAIL_AGENT: AgentActor = { kind: "agent" };
const SENIOR_NOTE_TITLE = "Sunny";

const rateLimiter = new RateLimiter(components.rateLimiter, {
  mailEscalationPush: { kind: "token bucket", rate: 6, period: HOUR, capacity: 6 },
});

interface EffectScope {
  ctx: MutationCtx;
  household: Doc<"households">;
  item: Doc<"mailItems">;
  facts: PolicyFacts;
  events: Map<string, Doc<"events">>;
}

type EffectKind = MailEffect["kind"];
type EffectOf<K extends EffectKind> = Extract<MailEffect, { kind: K }>;
type Handlers = {
  [K in EffectKind]: (scope: EffectScope, effect: EffectOf<K>) => Promise<MailEffectRecord>;
};

async function linkEvent(scope: EffectScope, eventId: Id<"events">, key: string): Promise<void> {
  const { ics, sender } = scope.facts;
  const senderDomain = linkDomain(sender);
  if (senderDomain === null) {
    throw new Error("The mail plan links an event for a sender Gmail did not verify");
  }
  const sequence = ics?.sequence;
  const existing = await linkOf(scope.ctx, scope.household._id, senderDomain, key);
  if (existing === null) {
    await scope.ctx.db.insert("mailEventLinks", {
      householdId: scope.household._id,
      eventId,
      appointmentKey: key,
      senderDomain,
      senderAddress: sender.address,
      mailItemId: scope.item._id,
      sequence,
    });
  } else if (existing.eventId !== eventId) {
    await scope.ctx.db.patch(existing._id, { eventId, sequence, cancelledSequence: undefined });
  } else if (existing.sequence !== sequence) {
    await scope.ctx.db.patch(existing._id, { sequence });
  }
}

async function markCancelled(ctx: MutationCtx, eventId: Id<"events">): Promise<void> {
  const links = await ctx.db
    .query("mailEventLinks")
    .withIndex("by_event", (q) => q.eq("eventId", eventId))
    .collect();
  for (const link of links) {
    if (isSlotKey(link.appointmentKey)) await ctx.db.delete(link._id);
    else await ctx.db.patch(link._id, { cancelledSequence: link.sequence ?? 0 });
  }
}

function eventOf(scope: EffectScope, eventId: string): Doc<"events"> {
  const event = scope.events.get(eventId);
  if (event === undefined)
    throw new Error(`The mail plan names event ${eventId} that Sunny did not give it`);
  return event;
}

async function postToCaregivers(
  scope: EffectScope,
  effect: EffectOf<"tell_caregivers" | "escalate">,
): Promise<void> {
  const { ctx, household, item } = scope;
  const postId = await postMail(ctx, household, item, effect.body, scope.facts.now);
  await ctx.db.patch(item._id, {
    caregiverPost: { postId, line: effect.line, summary: effect.summary },
  });
}

export async function pushEscalation(
  ctx: MutationCtx,
  household: Doc<"households">,
  item: Doc<"mailItems">,
  body: string,
): Promise<boolean> {
  return await pushToCaregivers(
    ctx,
    household,
    {
      kind: "mail_escalation",
      title: `Email for ${household.seniorPreferredName} needs you`,
      body,
      payload: { mailItemId: item._id },
    },
    async () => (await rateLimiter.limit(ctx, "mailEscalationPush", { key: household._id })).ok,
  );
}

const HANDLERS: Handlers = {
  add_event: async (scope, effect) => {
    const { date, time, durationMinutes } = effect.appointment;
    const added = await addEventCore(
      scope.ctx,
      MAIL_AGENT,
      scope.household._id,
      {
        title: appointmentTitle(effect.appointment.kind, time),
        onDate: date,
        startTime: time,
        durationMinutes: durationMinutes ?? undefined,
        place: effect.place,
      },
      scope.facts.now,
    );
    await linkEvent(scope, added.eventId, effect.appointmentKey);
    return { kind: "event_added", eventId: added.eventId };
  },
  reschedule_event: async (scope, effect) => {
    const event = eventOf(scope, effect.eventId);
    const { date, time, durationMinutes } = effect.appointment;
    await followOutsideChange(
      scope.ctx,
      "An email",
      MAIL_AGENT,
      scope.household,
      event,
      {
        onDate: date,
        startTime: time,
        ...(durationMinutes === null ? {} : { durationMinutes }),
        ...(effect.place === undefined ? {} : { place: effect.place }),
      },
      scope.facts.now,
    );
    await linkEvent(scope, event._id, effect.appointmentKey);
    return {
      kind: "event_rescheduled",
      eventId: event._id,
      fromDate: event.startsOn,
      fromTime: event.startTime,
    };
  },
  cancel_event: async (scope, effect) => {
    const { _id: eventId } = eventOf(scope, effect.eventId);
    const { ctx, household, item, facts } = scope;
    const actor: Actor = { ...MAIL_AGENT, mailItemId: item._id };
    await cancelEventCore(ctx, actor, household._id, eventId, facts.now);
    if (facts.ics !== null) await linkEvent(scope, eventId, icsKey(facts.ics));
    await markCancelled(ctx, eventId);
    return { kind: "event_cancelled", eventId };
  },
  already_on_calendar: async (scope, effect) => {
    const event = eventOf(scope, effect.eventId);
    await linkEvent(scope, event._id, effect.appointmentKey);
    return { kind: "already_on_calendar", eventId: event._id };
  },
  senior_note: async (scope, effect) => {
    const { ctx, household } = scope;
    const noteId = await ctx.db.insert("seniorNotes", {
      householdId: household._id,
      mailItemId: scope.item._id,
      text: effect.text,
      receivedAt: scope.facts.receivedAt,
      expiresAt: effect.expiresAt,
    });
    const devices = await ctx.db
      .query("devices")
      .withIndex("by_household", (q) => q.eq("householdId", household._id))
      .collect();
    for (const device of devices.filter((d) => d.kind === "senior_phone")) {
      await insertNotification(ctx, {
        householdId: household._id,
        kind: "senior_note",
        title: SENIOR_NOTE_TITLE,
        body: effect.text,
        payload: { noteId },
        recipientDeviceId: device._id,
        seniorNoteId: noteId,
      });
    }
    await refreshWall(ctx, household._id, scope.facts.now);
    return { kind: "senior_note", noteId };
  },
  tell_caregivers: async (scope, effect) => {
    await postToCaregivers(scope, effect);
    const pushed =
      effect.push &&
      (await pushToCaregivers(scope.ctx, scope.household, {
        kind: "mail_update",
        title: effect.title,
        body: effect.notice,
        payload: { mailItemId: scope.item._id },
      }));
    return { kind: "told_caregivers", pushed };
  },
  escalate: async (scope, effect) => {
    const { ctx, household } = scope;
    await postToCaregivers(scope, effect);
    const pushed = effect.push && (await pushEscalation(ctx, household, scope.item, effect.notice));
    return {
      kind: "escalated",
      reason: effect.reason,
      pushed,
      ...(effect.eventId === null ? {} : { eventId: eventOf(scope, effect.eventId)._id }),
      ...(effect.proposed === null ? {} : { proposed: effect.proposed }),
    };
  },
};

async function runEffect<K extends EffectKind>(
  scope: EffectScope,
  kind: K,
  effect: EffectOf<K>,
): Promise<MailEffectRecord> {
  return await HANDLERS[kind](scope, effect);
}

export async function carryOut(
  scope: EffectScope,
  effects: readonly MailEffect[],
): Promise<MailEffectRecord[]> {
  const records: MailEffectRecord[] = [];
  for (const effect of effects) records.push(await runEffect(scope, effect.kind, effect));
  return records;
}
