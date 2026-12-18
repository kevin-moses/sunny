import { Workpool } from "@convex-dev/workpool";
import { components, internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { findMember, householdCaregivers, verifiedPhone } from "./access";
import { pushStyle } from "./apnsPayload";
import type { PushRecipient, PushStyle } from "./apnsPayload";
import { isDueEntry } from "./dueTask";
import { findPhonePush, isSeniorCue, openActivity, planStart } from "./liveActivity";
import { ellipsize } from "./text";
import type { ApnsMessage, NotificationKind } from "./validators";

const MAX_PARALLEL_DELIVERIES = 10;
const MAX_PUSH_BODY = 178;

const DELIVERY_RETRY = { maxAttempts: 5, initialBackoffMs: 2_000, base: 2 };

export const deliveryPool = new Workpool(components.deliveryPool, {
  maxParallelism: MAX_PARALLEL_DELIVERIES,
  retryActionsByDefault: true,
  defaultRetryBehavior: DELIVERY_RETRY,
});

export const STUCK_AFTER_MS = 15 * 60 * 1000;

const LEASE_MS = 5 * 60 * 1000;

export const SWEEP_BATCH = 100;

export const MAX_ATTEMPTS = 12;

type SmsPolicy =
  { texted: false } | { texted: true; retryOnTimeout: boolean; hidesOlderAlert: boolean };

export const SMS_KIND_POLICY: Record<NotificationKind, SmsPolicy> = {
  senior_prompt: { texted: true, retryOnTimeout: false, hidesOlderAlert: false },
  caregiver_alert: { texted: true, retryOnTimeout: true, hidesOlderAlert: false },
  event_notice: { texted: true, retryOnTimeout: false, hidesOlderAlert: false },
  digest: { texted: true, retryOnTimeout: false, hidesOlderAlert: false },
  agent_flag: { texted: true, retryOnTimeout: true, hidesOlderAlert: true },
  family_message: { texted: true, retryOnTimeout: false, hidesOlderAlert: true },
  senior_reshow: { texted: true, retryOnTimeout: false, hidesOlderAlert: false },
  lock_screen_blind: { texted: false },
  senior_note: { texted: false },
  mail_escalation: { texted: true, retryOnTimeout: true, hidesOlderAlert: true },
  mail_update: { texted: true, retryOnTimeout: false, hidesOlderAlert: false },
};

const SMS_MAX_CHARS = 1_500;

const CAREGIVER_ALERT_SUFFIX = "Reply 1 if you're on it.";

export type NewNotification = Omit<
  Doc<"notificationOutbox">,
  "_id" | "_creationTime" | "state" | "channel" | "settledAt" | "attempts" | "detail"
>;

export type SmsRoute = { kind: "sms"; to: string; body: string; retryOnTimeout: boolean };

export type ApnsRoute = {
  kind: "apns";
  tokens: string[];
  title: string;
  body: string;
  data: Record<string, string>;
  style: PushStyle;
  smsFallback: SmsRoute | null;
};

export type LiveActivityRoute = {
  kind: "live_activity";
  deviceId: Id<"devices">;
  token: string;
  message: ApnsMessage;
  alertFallback: ApnsRoute | null;
};

type SkipRoute = { kind: "skip"; reason: string };

export type SendRoute = ApnsRoute | SmsRoute | LiveActivityRoute;

export type Route = SendRoute | SkipRoute;

export async function insertNotification(
  ctx: MutationCtx,
  row: NewNotification,
): Promise<Id<"notificationOutbox">> {
  const outboxId = await ctx.db.insert("notificationOutbox", { ...row, state: "pending" });
  await queueDelivery(ctx, outboxId);
  return outboxId;
}

async function queueDelivery(ctx: MutationCtx, outboxId: Id<"notificationOutbox">): Promise<void> {
  await deliveryPool.enqueueAction(
    ctx,
    internal.delivery.deliver,
    { outboxId },
    { onComplete: internal.delivery.onDeliveryComplete, context: { outboxId } },
  );
}

function smsText(row: Doc<"notificationOutbox">, canClaim: boolean): string {
  const parts = [row.title, row.body];
  if (row.kind === "caregiver_alert" && canClaim) parts.push(CAREGIVER_ALERT_SUFFIX);
  return parts
    .filter((p) => p.length > 0)
    .join("\n")
    .slice(0, SMS_MAX_CHARS);
}

async function blindStretchOver(ctx: QueryCtx, row: Doc<"notificationOutbox">): Promise<boolean> {
  const deviceId: unknown = row.payload["deviceId"];
  const blindSince: unknown = row.payload["blindSince"];
  const device = typeof deviceId === "string" ? ctx.db.normalizeId("devices", deviceId) : null;
  const push = device === null ? null : await findPhonePush(ctx, device);
  return push === null || push.blindSince !== blindSince;
}

async function staleReason(
  ctx: QueryCtx,
  row: Doc<"notificationOutbox">,
  now: number,
): Promise<string | null> {
  if (row.seniorNoteId !== undefined) {
    const note = await ctx.db.get(row.seniorNoteId);
    return note === null || note.expiresAt <= now ? "note_expired" : null;
  }
  if (row.kind === "lock_screen_blind") {
    return (await blindStretchOver(ctx, row)) ? "phone_not_blind" : null;
  }
  if (row.taskInstanceId === undefined) return null;
  const instance = await ctx.db.get(row.taskInstanceId);
  if (!instance) return "instance_gone";
  const done = instance.state === "confirmed" || instance.state === "resolved";
  if (row.kind === "caregiver_alert" && done) return "instance_closed";
  if (isSeniorCue(row) && !isDueEntry(instance)) return "instance_closed";
  return null;
}

const MAX_TOKENS_PER_USER = 20;

export async function userPushTokens(ctx: QueryCtx, userId: string): Promise<string[]> {
  const rows = await ctx.db
    .query("pushTokens")
    .withIndex("by_user", (q) => q.eq("userId", userId))
    .take(MAX_TOKENS_PER_USER);
  return rows.map((r) => r.token);
}

function pushData(row: Doc<"notificationOutbox">): Record<string, string> {
  const data: Record<string, string> = {
    notification_id: row._id,
    kind: row.kind,
    household_id: row.householdId,
  };
  if (row.taskInstanceId !== undefined) data["task_instance_id"] = row.taskInstanceId;
  return data;
}

function pushTitle(row: Doc<"notificationOutbox">): string {
  const custom: unknown = row.payload["pushTitle"];
  return typeof custom === "string" && custom !== "" ? custom : row.title;
}

function apnsRoute(
  row: Doc<"notificationOutbox">,
  tokens: string[],
  recipient: PushRecipient,
  smsFallback: SmsRoute | null,
): ApnsRoute {
  return {
    kind: "apns",
    tokens,
    title: pushTitle(row),
    body: row.body,
    data: pushData(row),
    style: pushStyle(row.kind, recipient),
    smsFallback,
  };
}

async function deviceRoute(
  ctx: MutationCtx,
  row: Doc<"notificationOutbox">,
  deviceId: Id<"devices">,
  now: number,
): Promise<ApnsRoute | LiveActivityRoute | SkipRoute> {
  const device = await ctx.db.get(deviceId);
  if (!device || device.householdId !== row.householdId) {
    return { kind: "skip", reason: "device_removed" };
  }
  const tokens = await userPushTokens(ctx, device.userId);
  const alert = tokens.length > 0 ? apnsRoute(row, tokens, { kind: "device" }, null) : null;
  const reshow = row.kind === "senior_reshow";
  const start = row.pushState === "gave_up" ? null : await planStart(ctx, row, device, now);
  if (start !== null) {
    return {
      kind: "live_activity",
      deviceId: device._id,
      token: start.token,
      message: await openActivity(ctx, row, device, start, now),
      alertFallback: reshow ? null : alert,
    };
  }
  if (reshow) return { kind: "skip", reason: "no_live_activity" };
  return alert ?? { kind: "skip", reason: "no_push_tokens" };
}

function smsRoute(
  row: Doc<"notificationOutbox">,
  member: Doc<"householdMembers">,
): SmsRoute | null {
  const policy = SMS_KIND_POLICY[row.kind];
  const to = verifiedPhone(member);
  if (!policy.texted || to === undefined) return null;
  return {
    kind: "sms",
    to,
    body: smsText(row, member.role !== "viewer"),
    retryOnTimeout: policy.retryOnTimeout,
  };
}

async function memberRoute(
  ctx: QueryCtx,
  row: Doc<"notificationOutbox">,
  userId: string,
): Promise<ApnsRoute | SmsRoute | SkipRoute> {
  const member = await findMember(ctx, row.householdId, userId);
  if (!member) return { kind: "skip", reason: "recipient_left" };
  const sms = smsRoute(row, member);
  const tokens = row.pushState === "gave_up" ? [] : await userPushTokens(ctx, userId);
  if (tokens.length > 0) {
    const recipient = { kind: "caregiver" as const, canClaim: member.role !== "viewer" };
    return apnsRoute(row, tokens, recipient, sms);
  }
  if (sms !== null) return sms;
  return {
    kind: "skip",
    reason: SMS_KIND_POLICY[row.kind].texted ? "no_verified_phone" : "no_push_tokens",
  };
}

export async function isReachableMember(
  ctx: QueryCtx,
  member: Doc<"householdMembers">,
): Promise<boolean> {
  if (verifiedPhone(member) !== undefined) return true;
  const token = await ctx.db
    .query("pushTokens")
    .withIndex("by_user", (q) => q.eq("userId", member.userId))
    .first();
  return token !== null;
}

export async function reachableMembers(
  ctx: QueryCtx,
  members: Doc<"householdMembers">[],
): Promise<Doc<"householdMembers">[]> {
  const reachable: Doc<"householdMembers">[] = [];
  for (const member of members) {
    if (await isReachableMember(ctx, member)) reachable.push(member);
  }
  return reachable;
}

export async function pushToCaregivers(
  ctx: MutationCtx,
  household: Doc<"households">,
  notice: { kind: NotificationKind; title: string; body: string; payload: Record<string, string> },
  admit: () => Promise<boolean> = async () => true,
): Promise<boolean> {
  const recipients = await reachableMembers(ctx, await householdCaregivers(ctx, household._id));
  if (recipients.length === 0 || !(await admit())) return false;
  for (const member of recipients) {
    await insertNotification(ctx, {
      householdId: household._id,
      kind: notice.kind,
      title: notice.title,
      body: ellipsize(notice.body, MAX_PUSH_BODY),
      payload: notice.payload,
      recipientUserId: member.userId,
    });
  }
  return true;
}

export async function resolveRoute(
  ctx: MutationCtx,
  row: Doc<"notificationOutbox">,
  now: number,
): Promise<Route> {
  const stale = await staleReason(ctx, row, now);
  if (stale !== null) return { kind: "skip", reason: stale };
  if (row.recipientDeviceId !== undefined) {
    return await deviceRoute(ctx, row, row.recipientDeviceId, now);
  }
  if (row.recipientUserId !== undefined) return await memberRoute(ctx, row, row.recipientUserId);
  return { kind: "skip", reason: "no_recipient" };
}

async function hasFallbackAfterPush(
  ctx: QueryCtx,
  row: Doc<"notificationOutbox">,
): Promise<boolean> {
  if (row.recipientUserId === undefined) return row.kind === "senior_prompt";
  const member = await findMember(ctx, row.householdId, row.recipientUserId);
  return member !== null && smsRoute(row, member) !== null;
}

export async function fallbackAfterPushGaveUp(
  ctx: MutationCtx,
  row: Doc<"notificationOutbox">,
  error: string,
): Promise<boolean> {
  if (row.pushState !== "retrying" || !(await hasFallbackAfterPush(ctx, row))) return false;
  await ctx.db.patch(row._id, { pushState: "gave_up", detail: `push gave up: ${error}` });
  await queueDelivery(ctx, row._id);
  return true;
}

export async function requeueStuckDeliveries(ctx: MutationCtx, now: number): Promise<number> {
  const rows = await ctx.db
    .query("notificationOutbox")
    .withIndex("by_state", (q) =>
      q.eq("state", "pending").lt("_creationTime", now - STUCK_AFTER_MS),
    )
    .take(SWEEP_BATCH);
  const idle = rows.filter((r) => (r.attemptStartedAt ?? 0) <= now - LEASE_MS);
  for (const row of idle) await queueDelivery(ctx, row._id);
  return idle.length;
}
