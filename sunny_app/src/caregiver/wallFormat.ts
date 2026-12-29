import type { FunctionReturnType } from 'convex/server';

import type { api } from '../backend/convexApi';
import { displayTime } from '../day/format';
import {
  addDays,
  currentLocalDate,
  daysBetween,
  formatLocalDate,
  localClockTime,
  parseLocalDate,
  weekdayName,
} from '../day/localDate';
import type { AgendaItem, DayViewData, EventOccurrence } from '../day/types';
import { nextItem, nowCard, type NowCard } from '../display/model';
import type {
  MORE_NUMBERS as BACKEND_MORE_NUMBERS,
  NOW_NOTES as BACKEND_NOW_NOTES,
} from '../../../sunny_backend/convex/lib/wall';
import { shortDate, type LifeCategory, type ProfileEntry } from './aboutFormat';

export type WallView = FunctionReturnType<typeof api.wall.view>;

export type WallSetting = NonNullable<ProfileEntry['wall']>;

export type NowPin = NonNullable<ProfileEntry['nowPin']>;

export type WallEntry = ProfileEntry & { wall: WallSetting };

export type DatedShow = Exclude<WallSetting['show'], 'always'>;

const NOW_NOTES: typeof BACKEND_NOW_NOTES = 3;

const MORE_NUMBERS: typeof BACKEND_MORE_NUMBERS = 2;

export const DISPLAY_OFFLINE_AFTER_MS = 10 * 60_000;

const DAYS_OFFERED = 7;

export const PHONE_CATEGORIES: readonly LifeCategory[] = ['person', 'doctor', 'place', 'other'];

export function displayName(seniorName: string | null): string {
  return seniorName === null ? 'the display' : `${seniorName}'s display`;
}

export function displayTitle(seniorName: string | null): string {
  return seniorName === null ? 'The display' : displayName(seniorName);
}

function daysAway(date: string, today: string): number | null {
  const from = parseLocalDate(today);
  const to = parseLocalDate(date);
  return from === null || to === null ? null : daysBetween(from, to);
}

function dayWord(date: string, today: string): string {
  const time = parseLocalDate(date);
  const days = daysAway(date, today);
  if (time === null || days === null || days < 0 || days >= DAYS_OFFERED) return shortDate(date);
  return days === 0 ? 'today' : weekdayName(time);
}

export function whenLabel(wall: WallSetting, today: string): string {
  if (wall.show === 'always') return 'Always';
  if (wall.date < today) return `Ended ${shortDate(wall.date)}`;
  const day = dayWord(wall.date, today);
  if (wall.show === 'until') return `Until ${day}`;
  return day === 'today' ? 'Today only' : `${day} only`;
}

export interface DayChoice {
  date: string;
  label: string;
}

export function dayChoices(today: string, chosen: string | null): DayChoice[] {
  const start = parseLocalDate(today);
  if (start === null) return [];
  const choices = Array.from({ length: DAYS_OFFERED }, (_, offset): DayChoice => {
    const time = addDays(start, offset);
    const label = offset === 0 ? 'Today' : offset === 1 ? 'Tomorrow' : weekdayName(time);
    return { date: formatLocalDate(time), label };
  });
  if (chosen === null || choices.some(({ date }) => date === chosen)) return choices;
  return [...choices, { date: chosen, label: shortDate(chosen) }];
}

export function isPinned(pin: NowPin | null, today: string): boolean {
  return pin !== null && pin.from <= today && (pin.to === null || today <= pin.to);
}

export function pinLabel(pin: NowPin | null, today: string): string {
  const label = 'Keep on the Now page';
  if (pin === null || pin.to === null || !isPinned(pin, today)) return label;
  return `${label} until ${dayWord(pin.to, today)}`;
}

export interface DisplayRowData {
  entry: WallEntry;
  place: string | null;
}

function placeTexts(view: WallView): Map<string, string | null> {
  return new Map([
    ...view.notes.map(
      ({ id }, i) => [id as string, i < NOW_NOTES ? null : 'On the Good to know page'] as const,
    ),
    ...view.numbers.map(({ id }) => [id as string, null] as const),
    ...view.moreNumbers.map(
      ({ id }, i) =>
        [
          id as string,
          i < MORE_NUMBERS
            ? 'On the Good to know page'
            : 'Not on the display: it has no room for more numbers',
        ] as const,
    ),
  ]);
}

function isWallEntry(entry: ProfileEntry): entry is WallEntry {
  return entry.wall !== null;
}

export function displayRows(entries: ProfileEntry[], view: WallView): DisplayRowData[] {
  const places = placeTexts(view);
  const onWall = entries.filter(isWallEntry);
  const shown = [...places].flatMap(([id, place]) =>
    onWall.filter((entry) => entry.id === id).map((entry) => ({ entry, place })),
  );
  const waiting = onWall
    .filter((entry) => !places.has(entry.id))
    .map((entry) => ({ entry, place: 'Not on the display today' }));
  return [...shown, ...waiting];
}

export function wallContentKey({ notes, numbers, moreNumbers }: WallView): string {
  return JSON.stringify([notes, numbers, moreNumbers]);
}

function cardContent(card: NowCard, leaving: WallView['leaving']) {
  if (card.kind === 'clear') {
    return leaving === null
      ? { kind: card.kind, allDone: card.allDone }
      : { kind: 'leaving' as const, ...leaving };
  }
  const { type, displayLabel, scheduledTime, pillDescription, step, snoozed } = card.task;
  return {
    kind: card.kind,
    type,
    label: displayLabel,
    time: scheduledTime,
    pillDescription,
    step,
    steps: card.steps,
    lead: snoozed ? 'Later' : card.overdue ? 'Still to do' : 'Now',
  };
}

export function nowPageContent(day: DayViewData, agenda: AgendaItem[], view: WallView) {
  const card = nowCard(day);
  const onCard = card.kind === 'clear' ? view.leaving : null;
  const isAhead = (event: EventOccurrence): boolean =>
    event.eventId !== onCard?.eventId || event.localDate !== onCard.localDate;
  const next = nextItem(
    { ...day, upcoming: day.upcoming.filter(isAhead) },
    agenda.filter((item) => item.kind !== 'event' || isAhead(item.event)),
    card.kind === 'task' ? card.task.instanceId : null,
  );
  return {
    header: day.header,
    date: day.localDate,
    card: cardContent(card, onCard),
    next: next === null ? null : `${next.title}, ${next.when}`,
    notes: view.notes.slice(0, NOW_NOTES).map(({ line }) => line),
    numbers: view.numbers.map(({ name, phone, slot }) => ({ name, phone, slot })),
  };
}

export type NowPageContent = ReturnType<typeof nowPageContent>;

function leavingWords(card: Extract<NowPageContent['card'], { kind: 'leaving' }>): string {
  const outing = card.directions.length > 0;
  return [
    `Leave at ${card.leaveAt}: ${card.label}${outing ? '' : ` at ${card.time}`}`,
    ...(card.driver === null ? [] : [`${card.driver} is driving`]),
    ...card.directions.map((step, i) => `${i + 1}. ${step.replace(/\.$/, '')}`),
    ...(outing || card.place === null ? [] : [card.place]),
  ].join('. ');
}

function cardWords(card: NowPageContent['card']): string {
  if (card.kind === 'clear') return card.allDone ? 'Everything is done' : 'Nothing to do right now';
  if (card.kind === 'leaving') return leavingWords(card);
  return `${card.lead}: ${card.label}, ${displayTime(card.time)}`;
}

export function pictureLabel(page: NowPageContent): string {
  const parts = [
    'Picture of the Now page',
    page.header,
    cardWords(page.card),
    page.next === null ? null : `Next up: ${page.next}`,
    page.notes.length === 0 ? null : `Good to know: ${page.notes.join('; ')}`,
    page.numbers.length === 0
      ? null
      : `Phone numbers: ${page.numbers.map(({ name, phone }) => `${name}, ${phone}`).join('; ')}`,
  ];
  return `${parts
    .filter((part) => part !== null)
    .map((part) => part.replace(/\.$/, ''))
    .join('. ')}.`;
}

function checkedTime(at: number, timezone: string, today: string): string | null {
  const clock = localClockTime(timezone, at);
  const date = currentLocalDate(timezone, at);
  if (clock === null || date === null) return null;
  const time = displayTime(clock);
  const days = daysAway(date, today);
  if (days === 0) return time;
  if (days === -1) return `${time} yesterday`;
  const start = parseLocalDate(date);
  const recent = start !== null && days !== null && days < 0 && days > -DAYS_OFFERED;
  return `${time} on ${recent ? weekdayName(start) : shortDate(date)}`;
}

export interface DisplayStatusInput {
  view: WallView;
  asOf: number;
  changePending: boolean;
  pictured: boolean;
  phoneOffline: boolean;
  day: Pick<DayViewData, 'timezone' | 'localDate'>;
  seniorName: string | null;
}

export interface DisplayStatus {
  text: string;
  serious: boolean;
}

function calm(text: string): DisplayStatus {
  return { text, serious: false };
}

export function displayStatus(input: DisplayStatusInput): DisplayStatus {
  const { view, asOf, changePending, pictured, phoneOffline, day, seniorName } = input;
  const subject = displayTitle(seniorName);
  if (view.display === null) {
    return calm('No display is paired. Notes and numbers will show once one is.');
  }
  const { lastCheckedAt } = view.display;
  if (lastCheckedAt === null) {
    return calm(`${subject} has not connected yet. Notes and numbers will show when it does.`);
  }
  const time = checkedTime(lastCheckedAt, day.timezone, day.localDate);
  const checked = time === null ? 'earlier' : `at ${time}`;
  if (phoneOffline) {
    return calm(
      `This phone is offline, so this may be out of date. ${subject} last checked ${checked}.`,
    );
  }
  if (asOf - lastCheckedAt > DISPLAY_OFFLINE_AFTER_MS) {
    const viewer = seniorName === null ? 'it still shows' : `${seniorName} still sees`;
    return {
      text: `${subject} is offline, so ${viewer} the page from ${time ?? 'earlier'}. It will catch up when it reconnects.`,
      serious: true,
    };
  }
  const lead = pictured ? 'This is the Now page. ' : '';
  if (changePending) {
    return calm(
      `${lead}${subject} may not have the latest change yet. It last checked ${checked}.`,
    );
  }
  return calm(`${lead}${subject} checked ${checked}.`);
}
