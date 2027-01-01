import { Workpool } from "@convex-dev/workpool";
import type { WorkId } from "@convex-dev/workpool";
import { components, internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx, QueryCtx } from "../_generated/server";
import { MINUTE_MS } from "./time";

const MAX_PARALLEL_MAIL_JOBS = 5;

const MAIL_RETRY = { maxAttempts: 3, initialBackoffMs: 5_000, base: 2 };

const TRIAGE_RETRY = { maxAttempts: 5, initialBackoffMs: 30_000, base: 2 };

export const TRIAGE_PICKUP_MS = 15 * MINUTE_MS;

export const mailPool = new Workpool(components.mailPool, {
  maxParallelism: MAX_PARALLEL_MAIL_JOBS,
  retryActionsByDefault: true,
  defaultRetryBehavior: MAIL_RETRY,
});

export async function jobInPool(ctx: QueryCtx, jobId: WorkId | undefined): Promise<boolean> {
  if (jobId === undefined) return false;
  return (await mailPool.status(ctx, jobId)).state !== "finished";
}

export const MAX_TRIAGE_ATTEMPTS = 10;

export function attemptsUsedUp(item: Doc<"mailItems">): boolean {
  return item.attempt - (item.heldClaims ?? 0) >= MAX_TRIAGE_ATTEMPTS;
}

type Allowance = "spend" | "refund" | "reset";

function heldClaimsAfter(
  { attempt, heldClaims }: Doc<"mailItems">,
  allowance: Allowance,
): number | undefined {
  switch (allowance) {
    case "spend":
      return heldClaims;
    case "refund":
      return (heldClaims ?? 0) + 1;
    case "reset":
      return attempt;
  }
}

export async function requeue(
  ctx: MutationCtx,
  item: Doc<"mailItems">,
  now: number,
  { allowance, withJob }: { allowance: Allowance; withJob: boolean },
): Promise<void> {
  await ctx.db.patch(item._id, {
    state: "queued",
    leaseUntil: now + TRIAGE_PICKUP_MS,
    heldClaims: heldClaimsAfter(item, allowance),
  });
  if (withJob) await enqueueTriage(ctx, item._id);
}

export async function enqueueTriage(ctx: MutationCtx, itemId: Id<"mailItems">): Promise<void> {
  const jobId = await mailPool.enqueueAction(
    ctx,
    internal.mailTriage.triage,
    { itemId },
    {
      onComplete: internal.mailTriage.onMailJobComplete,
      context: { itemId },
      retry: TRIAGE_RETRY,
    },
  );
  await ctx.db.patch(itemId, { jobId });
}
