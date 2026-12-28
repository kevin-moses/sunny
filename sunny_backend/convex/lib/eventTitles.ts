import { textKey } from "./text";

const STOP_WORDS = new Set(["the", "and", "for", "with", "appointment", "appt", "visit", "your"]);

export function titleWords(title: string): Set<string> {
  return new Set(
    textKey(title)
      .split(/[^a-z0-9]+/)
      .filter((w) => w.length >= 3 && !STOP_WORDS.has(w)),
  );
}

export function sharesWords(a: string, b: string): boolean {
  const words = titleWords(a);
  return [...titleWords(b)].some((w) => words.has(w));
}

export function similarTitles(a: string, b: string): boolean {
  if (textKey(a) === textKey(b)) return true;
  const [shorter, longer] = [titleWords(a), titleWords(b)].sort((x, y) => x.size - y.size);
  return shorter!.size > 0 && [...shorter!].every((word) => longer!.has(word));
}

export function appointmentIdentity({
  title,
  startsOn,
  startTime,
}: {
  title: string;
  startsOn: string;
  startTime: string;
}): string {
  return JSON.stringify([startsOn, startTime, textKey(title)]);
}
