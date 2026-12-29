import { internal } from "../_generated/api";
import type { Doc, Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import { canonicalJson } from "./contentHash";
import { SECOND_MS, localDate } from "./time";
import { loadWallSources, numberChoice, rankingOf } from "./wallData";
import type { WallSources } from "./wallData";
import { judgementOf } from "./wallQuestions";
import type { Judgement } from "./wallQuestions";

const JUDGE_AFTER_MS = 5 * SECOND_MS;

export function judgementFor(
  household: Doc<"households">,
  { notes, plan, today }: WallSources,
): Judgement | null {
  return household.backgroundPaused ? null : judgementOf(notes, plan.labels, today);
}

export async function refreshWall(
  ctx: MutationCtx,
  householdId: Id<"households">,
  now: number,
): Promise<void> {
  const household = await ctx.db.get(householdId);
  if (household === null) return;
  const sources = await loadWallSources(ctx, household, now);
  const { ranking, today } = sources;
  const fingerprint = judgementFor(household, sources)?.fingerprint ?? null;
  const next = {
    householdId,
    localDate: today,
    fingerprint,
    scores: ranking?.localDate === today ? ranking.scores : [],
    ...numberChoice(sources),
    refreshQueued: false,
  };
  if (ranking === null) await ctx.db.insert("wallRankings", next);
  else {
    const { _id, _creationTime: _, ...stored } = ranking;
    if (canonicalJson(stored) !== canonicalJson(next)) await ctx.db.replace(_id, next);
  }
  if (fingerprint !== null && fingerprint !== ranking?.fingerprint) {
    await ctx.scheduler.runAfter(JUDGE_AFTER_MS, internal.wall.judge, {
      householdId,
      fingerprint,
      attempt: 1,
    });
  }
}

export async function wallDayPlanChanged(
  ctx: MutationCtx,
  householdId: Id<"households">,
): Promise<void> {
  const ranking = await rankingOf(ctx, householdId);
  if (ranking === null || ranking.fingerprint === null || ranking.refreshQueued) return;
  await ctx.db.patch(ranking._id, { refreshQueued: true });
  await ctx.scheduler.runAfter(0, internal.wall.refresh, { householdId });
}

export async function refreshWallOnNewDay(
  ctx: MutationCtx,
  household: Doc<"households">,
  now: number,
): Promise<void> {
  const ranking = await rankingOf(ctx, household._id);
  if (ranking?.localDate === localDate(now, household.timezone)) return;
  await refreshWall(ctx, household._id, now);
}
