import type { OccurrenceJson } from "./occurrences";
import { clockTime } from "./deviceWording";
import { dateLabel, weekdayName } from "./time";

const MAX_VISITS = 8;

export type AheadEvent = Pick<OccurrenceJson, "label" | "startTime" | "localDate" | "place">;

export interface ComingUpVisit {
  day: string;
  time: string;
  label: string;
  place: string | null;
}

function firstOfEach(events: AheadEvent[]): AheadEvent[] {
  const seen = new Set<string>();
  return events.filter(({ startTime, label }) => {
    const repeat = `${startTime} ${label}`;
    return !seen.has(repeat) && seen.add(repeat);
  });
}

export function comingUp(ahead: AheadEvent[], today: string): ComingUpVisit[] {
  return firstOfEach(ahead.filter((event) => event.localDate > today))
    .slice(0, MAX_VISITS)
    .map(({ localDate, startTime, label, place }) => ({
      day: `${weekdayName(localDate)}, ${dateLabel(localDate)}`,
      time: clockTime(startTime),
      label,
      place,
    }));
}
