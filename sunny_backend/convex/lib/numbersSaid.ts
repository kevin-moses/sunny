import {
  MAX_NATIONAL_DIGITS,
  digitsOf,
  isNationalLength,
  keyOf,
  numberRuns,
  runKey,
} from "./phoneRuns";
import type { NumberRun } from "./phoneRuns";

const MIN_PHONE_DIGITS = 7;
const DATE =
  /(?<![\d/.-])(?:\d{4}-\d{1,2}-\d{1,2}|(\d{1,2})([/.-])\d{1,2}\2(?:\d{4}|\d{2}))(?![\d/-])/g;

function phoneSized(digits: string): boolean {
  return digits.length >= MIN_PHONE_DIGITS;
}

function holdsMore({ text }: NumberRun): boolean {
  const digits = digitsOf(text);
  return (
    !/^(?:\+|0)/.test(text) && digits.length >= MAX_NATIONAL_DIGITS && !isNationalLength(digits)
  );
}

interface Part {
  key: string;
  before: string;
  after: string;
}

function partsOf(run: NumberRun): Part[] {
  const groups = run.text.match(/\p{Nd}+/gu) ?? [];
  const parts: Part[] = [];
  for (let from = 0; from < groups.length; from += 1) {
    let digits = "";
    for (let to = from; to < groups.length; to += 1) {
      digits += groups[to]!;
      if (digits.length > MAX_NATIONAL_DIGITS) break;
      if (!isNationalLength(digits)) continue;
      parts.push({
        key: keyOf(digits, to === groups.length - 1 ? run.extension : null),
        before: groups.slice(0, from).join(""),
        after: groups.slice(to + 1).join(""),
      });
    }
  }
  return parts;
}

export function numbersSaid(message: string): string[] {
  return numberRuns(message)
    .filter((run) => !run.extensionUnclear)
    .flatMap((run) => [
      runKey(run),
      ...(holdsMore(run) ? partsOf(run).map((part) => part.key) : []),
    ]);
}

function isKnown(run: NumberRun, known: ReadonlySet<string>): boolean {
  if (known.has(runKey(run))) return true;
  return (
    holdsMore(run) &&
    partsOf(run).some(
      ({ key, before, after }) => known.has(key) && !phoneSized(before) && !phoneSized(after),
    )
  );
}

export function phonesInText(text: string): NumberRun[] {
  return numberRuns(text.replace(DATE, "date")).filter((run) => phoneSized(digitsOf(run.text)));
}

export function unknownPhone(text: string, known: ReadonlySet<string>): string | null {
  return phonesInText(text).find((run) => !isKnown(run, known))?.text ?? null;
}
