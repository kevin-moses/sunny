import type { Doc } from "../_generated/dataModel";
import { addDays, isoWeekday } from "./time";

export type OffCalendar = NonNullable<Doc<"events">["offCalendar"]>;
export type EndedWeekday = OffCalendar["ended"][number];

const DAYS_BETWEEN_REPEATS = 7;
const DATES_THAT_MAKE_AN_END = 2;

export interface CalendarCheck {
  repeatDays: number[];
  gone: string[];
  held: string[];
  through: string;
  today: string;
}

function inOrder(dates: string[]): string[] {
  return [...new Set(dates)].sort();
}

function firstOn(weekday: number, from: string): string {
  return addDays(from, (weekday - isoWeekday(from) + DAYS_BETWEEN_REPEATS) % DAYS_BETWEEN_REPEATS);
}

function reaches({ weekday, from }: EndedWeekday, date: string): boolean {
  return isoWeekday(date) === weekday && date >= from;
}

export function hasEnded(ended: EndedWeekday[], date: string): boolean {
  return ended.some((end) => !end.stillOn && reaches(end, date));
}

export function isOffCalendar(
  { startTime, offCalendar }: Pick<Doc<"events">, "startTime" | "offCalendar">,
  date: string,
): boolean {
  if (offCalendar?.startTime !== startTime || offCalendar.stillOn.includes(date)) return false;
  return offCalendar.dates.includes(date) || hasEnded(offCalendar.ended, date);
}

function withDatesBack(
  { dates, ended }: OffCalendar,
  { held, through }: CalendarCheck,
): Pick<OffCalendar, "dates" | "ended"> {
  const skipped: string[] = [];
  const stillEnded = ended.flatMap((end) => {
    const lastBack = held.filter((date) => reaches(end, date)).at(-1);
    if (lastBack === undefined) return [end];
    for (let date = end.from; date < lastBack; date = addDays(date, DAYS_BETWEEN_REPEATS)) {
      if (!end.stillOn) skipped.push(date);
    }
    const from = addDays(lastBack, DAYS_BETWEEN_REPEATS);
    return from <= through ? [{ ...end, from }] : [];
  });
  return { dates: [...dates, ...skipped], ended: stillEnded };
}

function endOf(missing: string[], held: string[], weekdays: number[]): string | undefined {
  const onWeekdays = (date: string) => weekdays.includes(isoWeekday(date));
  const lastHeld = held.filter(onWeekdays).at(-1) ?? "";
  const after = missing.filter((date) => onWeekdays(date) && date > lastHeld);
  return after.length >= DATES_THAT_MAKE_AN_END ? after[0] : undefined;
}

function withNewEnds(
  ended: EndedWeekday[],
  missing: string[],
  { held, repeatDays }: CalendarCheck,
): EndedWeekday[] {
  const wholeEnd = endOf(missing, held, repeatDays);
  const found = repeatDays.flatMap((weekday): EndedWeekday[] => {
    const from = wholeEnd ?? endOf(missing, held, [weekday]);
    const known = ended.find((end) => end.weekday === weekday);
    if (from === undefined || known?.stillOn) return [];
    const first = firstOn(weekday, from);
    return known && known.from <= first ? [] : [{ weekday, from: first, stillOn: false }];
  });
  const replaced = new Set(found.map(({ weekday }) => weekday));
  return [...ended.filter(({ weekday }) => !replaced.has(weekday)), ...found].sort(
    (a, b) => a.weekday - b.weekday,
  );
}

export function offCalendarAfter(
  before: OffCalendar,
  check: CalendarCheck,
): OffCalendar | undefined {
  const { gone, held, today } = check;
  const back = withDatesBack(before, check);
  const dates = inOrder([...back.dates, ...gone]).filter(
    (date) => date >= today && !held.includes(date),
  );
  const openEnds = back.ended.filter(({ stillOn }) => !stillOn).map(({ from }) => from);
  const ended =
    gone.length === 0
      ? back.ended
      : withNewEnds(back.ended, inOrder([...dates, ...openEnds]), check);
  const after = {
    startTime: before.startTime,
    dates: dates.filter((date) => !hasEnded(ended, date)),
    ended,
    stillOn: before.stillOn.filter(
      (date) => date >= today && !held.includes(date) && !gone.includes(date),
    ),
  };
  return after.dates.length + after.ended.length + after.stillOn.length === 0 ? undefined : after;
}

export function saidStillOn(
  off: OffCalendar,
  said: { dates: string[]; later: boolean },
): OffCalendar {
  return {
    ...off,
    dates: off.dates.filter((date) => !said.dates.includes(date)),
    ended: said.later ? off.ended.map((end) => ({ ...end, stillOn: true })) : off.ended,
    stillOn: inOrder([...off.stillOn, ...said.dates]),
  };
}
