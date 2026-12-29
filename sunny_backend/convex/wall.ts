import { v } from "convex/values";
import { internal } from "./_generated/api";
import type { Doc, Id } from "./_generated/dataModel";
import { action, internalAction, internalMutation, query } from "./_generated/server";
import type { ActionCtx } from "./_generated/server";
import { loadHousehold, requireCaregiverReader } from "./lib/access";
import { askJev } from "./lib/jevClient";
import { jevFailure } from "./lib/jevFailure";
import { leavingCard, loadLeavingEvent } from "./lib/leaving";
import type { LeavingCard } from "./lib/leaving";
import { PROBE_EVERY_MS, enterGate } from "./lib/serviceHolds";
import { minutes } from "./lib/time";
import type { CarouselPage } from "./lib/validators";
import type { NowNumber, WallNote, WallNumber } from "./lib/wall";
import { loadWall, loadWallSources, pairedDisplay, rankingOf } from "./lib/wallData";
import type { WallRequest } from "./lib/wallQuestions";
import { judgementFor, refreshWall } from "./lib/wallRefresh";
import { closeHolds, openHold } from "./serviceHolds";

const RETRY_AFTER_MS = [minutes(1), minutes(5), minutes(30)];

export interface WallDisplay {
  name: string | null;
  lastCheckedAt: number | null;
  page: CarouselPage | null;
}

export interface WallView {
  display: WallDisplay | null;
  notes: WallNote[];
  numbers: NowNumber[];
  moreNumbers: WallNumber[];
  leaving: LeavingCard | null;
}

function displayView(device: Doc<"devices">): WallDisplay {
  const checks = [device.lastSeenAt, device.lastFrame?.checkedAt].filter((t) => t !== undefined);
  return {
    name: device.name ?? null,
    lastCheckedAt: checks.length === 0 ? null : Math.max(...checks),
    page: device.lastFrame?.page ?? null,
  };
}

export const view = query({
  args: { householdId: v.id("households"), minute: v.optional(v.number()) },
  handler: async (ctx, { householdId }): Promise<WallView> => {
    await requireCaregiverReader(ctx, householdId);
    const now = Date.now();
    const household = await loadHousehold(ctx, householdId);
    const [device, wall, leaving] = await Promise.all([
      pairedDisplay(ctx, householdId),
      loadWall(ctx, householdId, now),
      loadLeavingEvent(ctx, household, now),
    ]);
    return {
      display: device === null ? null : displayView(device),
      ...wall,
      leaving: leavingCard(leaving),
    };
  },
});

export const preview = action({
  args: { householdId: v.id("households") },
  handler: async (ctx, { householdId }): Promise<ArrayBuffer> =>
    await ctx.runAction(internal.deviceFrame.drawPreview, { householdId }),
});

export const refresh = internalMutation({
  args: { householdId: v.id("households") },
  handler: async (ctx, { householdId }): Promise<null> => {
    await refreshWall(ctx, householdId, Date.now());
    return null;
  },
});

type Claim =
  | { kind: "stale" }
  | { kind: "held" }
  | {
      kind: "ask";
      request: WallRequest;
      noteKeys: Record<string, string>;
      probe: boolean;
      now: number;
    };

export const claimJudgement = internalMutation({
  args: { householdId: v.id("households"), fingerprint: v.string() },
  handler: async (ctx, { householdId, fingerprint }): Promise<Claim> => {
    const now = Date.now();
    const household = await loadHousehold(ctx, householdId);
    const judgement = judgementFor(household, await loadWallSources(ctx, household, now));
    if (judgement?.fingerprint !== fingerprint) return { kind: "stale" };
    const gate = await enterGate(ctx, ["jev"], now);
    if (gate === "held") return { kind: "held" };
    const { request, noteKeys } = judgement;
    return { kind: "ask", request, noteKeys, probe: gate === "probe", now };
  },
});

export const saveJudgement = internalMutation({
  args: {
    householdId: v.id("households"),
    fingerprint: v.string(),
    scores: v.array(v.object({ noteKey: v.string(), score: v.number() })),
  },
  handler: async (ctx, { householdId, fingerprint, scores }): Promise<boolean> => {
    const ranking = await rankingOf(ctx, householdId);
    if (ranking?.fingerprint !== fingerprint) return false;
    await ctx.db.patch(ranking._id, { scores });
    return true;
  },
});

type JudgeOutcome = "stale" | "held" | "saved" | "retrying" | "gave_up";

interface JudgeJob {
  householdId: Id<"households">;
  fingerprint: string;
  attempt: number;
}

async function waitForJev(ctx: ActionCtx, job: JudgeJob): Promise<JudgeOutcome> {
  await ctx.scheduler.runAfter(PROBE_EVERY_MS, internal.wall.judge, job);
  return "held";
}

async function settleFailure(
  ctx: ActionCtx,
  job: JudgeJob,
  since: number,
  e: unknown,
): Promise<JudgeOutcome> {
  const cause = jevFailure(e) ?? "retry";
  if (cause === "jev_hold") {
    await openHold(ctx, "jev", String(e), since);
    return await waitForJev(ctx, job);
  }
  const delay = cause === "retry" ? RETRY_AFTER_MS[job.attempt - 1] : undefined;
  if (delay === undefined) {
    console.error(`The wall's notes keep their plain order: ${String(e)}`);
    return "gave_up";
  }
  await ctx.scheduler.runAfter(delay, internal.wall.judge, { ...job, attempt: job.attempt + 1 });
  return "retrying";
}

function scoresOf(
  answers: Record<string, unknown>,
  noteKeys: Record<string, string>,
): { noteKey: string; score: number }[] {
  return Object.entries(noteKeys).flatMap(([name, noteKey]) => {
    const score = answers[name];
    return typeof score === "number" ? [{ noteKey, score }] : [];
  });
}

export const judge = internalAction({
  args: { householdId: v.id("households"), fingerprint: v.string(), attempt: v.number() },
  handler: async (ctx, job): Promise<JudgeOutcome> => {
    const { householdId, fingerprint } = job;
    const claim: Claim = await ctx.runMutation(internal.wall.claimJudgement, {
      householdId,
      fingerprint,
    });
    if (claim.kind === "stale") return "stale";
    if (claim.kind === "held") return await waitForJev(ctx, job);
    let answers: Record<string, unknown>;
    try {
      answers = (await askJev(claim.request)).answers;
    } catch (e) {
      return await settleFailure(ctx, job, claim.now, e);
    }
    if (claim.probe) await closeHolds(ctx, ["jev"], claim.now);
    const saved = await ctx.runMutation(internal.wall.saveJudgement, {
      householdId,
      fingerprint,
      scores: scoresOf(answers, claim.noteKeys),
    });
    return saved ? "saved" : "stale";
  },
});
