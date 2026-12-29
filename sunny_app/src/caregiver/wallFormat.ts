import type { FunctionReturnType } from 'convex/server';

import type { api } from '../backend/convexApi';
import { displayTime, relativeDayName } from '../day/format';
import {
  addDays,
  currentLocalDate,
  daysBetween,
  formatLocalDate,
  localClockTime,
  parseLocalDate,
  weekdayName,
} from '../day/localDate';
import type { DayViewData } from '../day/types';
import { shortDate, type LifeCategory, type ProfileEntry } from './aboutFormat';
import { travelParts } from './format';

export type WallView = FunctionReturnType<typeof api.wall.view>;

export type NowPage = WallView['nowPage'];

export type WallSetting = NonNullable<ProfileEntry['wall']>;

export type NowPin = NonNullable<ProfileEntry['nowPin']>;

export type WallEntry = ProfileEntry & { wall: WallSetting };

export type DatedShow = Exclude<WallSetting['show'], 'always'>;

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

interface DayChoice {
  date: string;
  label: string;
}

export function dayChoices(today: string, chosen: string | null): DayChoice[] {
  const start = parseLocalDate(today);
  if (start === null) return [];
  const choices = Array.from({ length: DAYS_OFFERED }, (_, offset): DayChoice => {
    const date = formatLocalDate(addDays(start, offset));
    return { date, label: relativeDayName(date, today) ?? shortDate(date) };
  });
  if (chosen === null || choices.some(({ date }) => date === chosen)) return choices;
  return [...choices, { date: chosen, label: shortDate(chosen) }];
}

type WallPlace = WallView['places'][string];

function placeWords(entry: WallEntry, place: WallPlace | undefined): string | null {
  switch (place) {
    case undefined:
      return 'Not on the display today';
    case 'now_page':
      return null;
    case 'good_to_know_page':
      return 'On the Good to know page';
    case 'page_not_drawn':
      return 'Not on the display: it belongs on the Good to know page. The display cannot show this page yet.';
    case 'no_room':
      return `Not on the display: it has no room for more ${entry.phone === null ? 'notes' : 'numbers'}`;
    case 'cannot_draw':
      return 'Not on the display: the display cannot draw this';
  }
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

function isWallEntry(entry: ProfileEntry): entry is WallEntry {
  return entry.wall !== null;
}

export function displayRows(entries: ProfileEntry[], view: WallView): DisplayRowData[] {
  const { places, notes, numbers, moreNumbers } = view;
  const onWall = entries.filter(isWallEntry);
  const shown = [...notes, ...numbers, ...moreNumbers].flatMap(({ id }) =>
    onWall.filter((entry) => entry.id === id),
  );
  const waiting = onWall.filter((entry) => !shown.includes(entry));
  return [...shown, ...waiting].map((entry) => ({
    entry,
    place: placeWords(entry, places[entry.id]),
  }));
}

function taskWords(card: Extract<NowPage['card'], { kind: 'task' }>): string[] {
  const { lead, label, time, pillDescription, step } = card;
  if (step !== null) {
    return [`${lead}: ${label}`, `Step ${step.index + 1} of ${step.count}: ${step.text}`];
  }
  return [`${lead}: ${label}, ${time}`, ...(pillDescription === null ? [] : [pillDescription])];
}

function leavingWords(card: Extract<NowPage['card'], { kind: 'leaving' }>): string[] {
  const outing = card.directions.length > 0;
  return [
    `Leave at ${card.leaveAt}: ${card.label}${outing ? '' : ` at ${card.time}`}`,
    ...travelParts(card),
    ...(outing || card.place === null ? [] : [card.place]),
  ];
}

function cardWords(card: NowPage['card']): string[] {
  switch (card.kind) {
    case 'clear':
      return [card.allDone ? 'Everything is done' : 'Nothing to do right now'];
    case 'task':
      return taskWords(card);
    case 'leaving':
      return leavingWords(card);
  }
}

export function pictureLabel({ header, card, next, notes, numbers }: NowPage): string {
  const parts = [
    'Picture of the Now page',
    header,
    ...cardWords(card),
    ...(next === null ? [] : [`Next up: ${next}`]),
    ...(notes.length === 0 ? [] : [`Good to know: ${notes.join('; ')}`]),
    ...(numbers.length === 0
      ? []
      : [`Phone numbers: ${numbers.map(({ name, phone }) => `${name}, ${phone}`).join('; ')}`]),
  ];
  return `${parts.map((part) => part.replace(/\.$/, '')).join('. ')}.`;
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
  display: WallView['display'];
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
  const { display, pictured, phoneOffline, day, seniorName } = input;
  const subject = displayTitle(seniorName);
  if (display.kind === 'none') {
    return calm('No display is paired. Notes and numbers will show once one is.');
  }
  const { kind, lastCheckedAt } = display;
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
  if (kind === 'never_fetched') {
    return calm(
      `${subject} checked ${checked}, but it has not shown any notes or phone numbers yet.`,
    );
  }
  if (kind === 'offline') {
    const viewer = seniorName === null ? 'it may still show' : `${seniorName} may still see`;
    return {
      text: `${subject} is offline, so ${viewer} the page from ${time ?? 'earlier'}. It will catch up when it reconnects.`,
      serious: true,
    };
  }
  const lead = pictured ? 'This is the Now page. ' : '';
  if (kind === 'change_pending') {
    return calm(
      `${lead}${subject} may not have the latest change yet. It last checked ${checked}.`,
    );
  }
  return calm(`${lead}${subject} checked ${checked}.`);
}
