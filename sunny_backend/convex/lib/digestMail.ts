import type { Doc, Id } from "../_generated/dataModel";
import type { QueryCtx } from "../_generated/server";
import { escalatedEffect, recordedHeader } from "./mailFacts";
import { NEEDS_ACTION } from "./mailJudge";
import { displayHeader } from "./mailProse";
import { offerNotice } from "./phoneOfferText";
import { mailHeldSince } from "./serviceHolds";
import { joinLines } from "./text";
import { minutes } from "./time";

export const ITEMS_READ_CAP = 300;
const UNCHECKED_AFTER_MS = minutes(180);

const MOST_URGENT_FIRST = ["needs", "accounts", "unsure", "updates"] as const;

export type MailGroup = (typeof MOST_URGENT_FIRST)[number] | "filtered";

interface MailFinding {
  group: MailGroup;
  detail: string;
}

const UNREAD: MailFinding = {
  group: "needs",
  detail: "Sunny could not read this email. Please look at it in Gmail.",
};

export interface MailEntry extends MailFinding {
  sender: string;
}

export type MailReading =
  | { kind: "not_connected" }
  | { kind: "disconnected" }
  | { kind: "stopped"; since: number }
  | { kind: "reading" };

export interface DigestMail {
  reading: MailReading;
  entries: MailEntry[];
  isCutOff: boolean;
}

async function readingOf(
  ctx: QueryCtx,
  householdId: Id<"households">,
  now: number,
): Promise<MailReading> {
  const mailboxes = await ctx.db
    .query("mailboxes")
    .withIndex("by_household", (q) => q.eq("householdId", householdId))
    .collect();
  if (mailboxes.length === 0) return { kind: "not_connected" };
  if (mailboxes.some((mailbox) => mailbox.status !== "active")) return { kind: "disconnected" };
  const heldSince = await mailHeldSince(ctx);
  const checks = mailboxes.map((mailbox) => mailbox.lastPolledAt ?? mailbox._creationTime);
  const unchecked = checks.filter((at) => at < now - UNCHECKED_AFTER_MS);
  const stops = heldSince === null ? unchecked : [...unchecked, heldSince];
  return stops.length === 0 ? { kind: "reading" } : { kind: "stopped", since: Math.min(...stops) };
}

function postGroup(item: Doc<"mailItems">): MailGroup {
  const escalated = escalatedEffect(item);
  if (escalated === undefined) return "updates";
  if (item.verdict !== "needs_decision") return "needs";
  if (escalated.reason === "account_or_credentials") return "accounts";
  const unsure =
    escalated.reason === "unknown_sender" ||
    (escalated.reason === "other" && item.judgeRule !== NEEDS_ACTION.id);
  return unsure ? "unsure" : "needs";
}

function postDetail(item: Doc<"mailItems">, body: string): string {
  const [, ...summary] = body.split("\n");
  const onlySummary = item.verdict === "needs_decision" && summary.length > 0;
  return joinLines(onlySummary ? summary.join("\n") : body.replaceAll("\n", " "));
}

async function findingsIn(
  ctx: QueryCtx,
  household: Doc<"households">,
  item: Doc<"mailItems">,
): Promise<MailFinding[]> {
  if (item.state === "failed" || item.rule === "unparseable") return [UNREAD];
  const findings: MailFinding[] = [];
  const post = item.caregiverPost && (await ctx.db.get(item.caregiverPost.postId));
  if (post) findings.push({ group: postGroup(item), detail: postDetail(item, post.body) });
  for (const effect of item.effects ?? []) {
    if (effect.kind === "senior_note") {
      const note = await ctx.db.get(effect.noteId);
      if (note === null) continue;
      const detail = `Sunny told ${household.seniorPreferredName}: ${note.text}`;
      findings.push({ group: "updates", detail });
    } else if (effect.kind === "already_on_calendar") {
      findings.push({ group: "updates", detail: "This appointment was already on the calendar." });
    } else if (effect.kind === "phone_offered") {
      const offer = await ctx.db.get(effect.offerId);
      if (offer === null) continue;
      findings.push(
        offer.state.kind === "pending"
          ? { group: "needs", detail: offerNotice(offer.target.name) }
          : { group: "updates", detail: `An email gave a phone number for ${offer.target.name}.` },
      );
    }
  }
  return findings;
}

function senderOf(item: Doc<"mailItems">, group: MailGroup, timezone: string): string {
  const recorded = recordedHeader(item);
  if (recorded === null) return "Unknown sender";
  const header = displayHeader({ ...recorded, timezone });
  const name = header.senderName ?? header.senderAddress;
  return header.senderVerified || group === "filtered" ? name : `${name} (sender not verified)`;
}

async function entryFor(
  ctx: QueryCtx,
  household: Doc<"households">,
  item: Doc<"mailItems">,
): Promise<MailEntry | null> {
  if (item.rule === "gone") return null;
  const findings = await findingsIn(ctx, household, item);
  const isOwnMail = item.sender?.address === item.account;
  if (findings.length === 0 && isOwnMail) return null;
  const group = MOST_URGENT_FIRST.find((g) => findings.some((f) => f.group === g)) ?? "filtered";
  return {
    group,
    sender: senderOf(item, group, household.timezone),
    detail: findings.map(({ detail }) => detail).join(" "),
  };
}

export async function gatherDigestMail(
  ctx: QueryCtx,
  household: Doc<"households">,
  since: number,
  now: number,
): Promise<DigestMail> {
  const [reading, items] = await Promise.all([
    readingOf(ctx, household._id, now),
    ctx.db
      .query("mailItems")
      .withIndex("by_household_settled", (q) =>
        q.eq("householdId", household._id).gt("settledAt", since),
      )
      .order("desc")
      .take(ITEMS_READ_CAP),
  ]);
  const entries = await Promise.all(items.map((item) => entryFor(ctx, household, item)));
  return {
    reading,
    entries: entries.filter((entry) => entry !== null),
    isCutOff: items.length === ITEMS_READ_CAP,
  };
}
