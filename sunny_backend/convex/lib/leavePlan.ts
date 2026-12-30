import type { Doc } from "../_generated/dataModel";
import { textKey } from "./text";

const PLAN_PARTS = ["leaveAt", "driver", "directions"] as const;

type PlanPart = (typeof PLAN_PARTS)[number];

type PlannedFor = Pick<Doc<"events">, "title" | "startsOn" | "startTime" | "place">;

export type LeavePlan = Pick<Doc<"events">, PlanPart>;

export type AlteredDetail = "title" | "date" | "time" | "place";

export type ChangeSource = "caregiver" | "outside" | "entry_gone";

type SentPlan = { [P in PlanPart]?: LeavePlan[P] | null };

function wordsOf(text: string | undefined): string {
  return textKey((text ?? "").normalize("NFKC").replace(/[\p{P}\s]+/gu, " "));
}

function sameText(a: string | undefined, b: string | undefined): boolean {
  return wordsOf(a) === wordsOf(b);
}

export function alteredDetails(before: PlannedFor, after: PlannedFor): AlteredDetail[] {
  const altered: Record<AlteredDetail, boolean> = {
    title: !sameText(before.title, after.title),
    date: before.startsOn !== after.startsOn,
    time: before.startTime !== after.startTime,
    place: !sameText(before.place, after.place),
  };
  return (["title", "date", "time", "place"] as const).filter((detail) => altered[detail]);
}

function staleParts(
  altered: AlteredDetail[],
  sent: SentPlan,
  source: ChangeSource,
): readonly PlanPart[] {
  if (source === "entry_gone") return PLAN_PARTS;
  if (source === "outside") return altered.length === 0 ? [] : PLAN_PARTS;
  return PLAN_PARTS.filter(
    (part) =>
      sent[part] === undefined &&
      ((part === "leaveAt" && altered.includes("time")) ||
        (part === "directions" && altered.includes("place"))),
  );
}

export function followPlan(
  current: LeavePlan,
  sent: SentPlan,
  altered: AlteredDetail[],
  source: ChangeSource,
): { plan: LeavePlan; removed: LeavePlan } {
  const stale = staleParts(altered, sent, source);
  const kept = <P extends PlanPart>(part: P): LeavePlan[P] => {
    const change: LeavePlan[P] | null | undefined = sent[part];
    if (stale.includes(part)) return undefined;
    return change === undefined ? current[part] : (change ?? undefined);
  };
  return {
    plan: { leaveAt: kept("leaveAt"), driver: kept("driver"), directions: kept("directions") },
    removed: Object.fromEntries(
      stale.filter((part) => current[part] !== undefined).map((part) => [part, current[part]]),
    ),
  };
}

export function removedAnything(removed: LeavePlan): boolean {
  return PLAN_PARTS.some((part) => removed[part] !== undefined);
}
