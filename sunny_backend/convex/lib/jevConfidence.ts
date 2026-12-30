import type { JevAnswer, JevAnswers } from "./mailTypes";

export type Level = "yes" | "unsure" | "no";

const SURE = 0.7;

export type Picked = Exclude<JevAnswer, number>;

function isSure(probability: number): boolean {
  return probability >= SURE;
}

export function level(probability: number): Level {
  if (isSure(probability)) return "yes";
  if (isSure(1 - probability)) return "no";
  return "unsure";
}

export function sure(pick: Picked): string | null {
  return isSure(pick.probability) ? pick.choice : null;
}

export function oneOf<T extends string>(values: readonly T[], value: string | null): T | null {
  return values.find((v) => v === value) ?? null;
}

export function probabilityOf(answers: JevAnswers, name: string): number {
  const answer = answers[name];
  if (typeof answer === "number") return answer;
  throw new Error(`No Noul answer for ${name}`);
}

export function pickOf(answers: JevAnswers, name: string): Picked {
  const answer = answers[name];
  if (typeof answer === "object") return answer;
  throw new Error(`No Choice answer for ${name}`);
}
