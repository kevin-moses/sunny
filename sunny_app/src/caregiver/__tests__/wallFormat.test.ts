import { describe, expect, it } from '@jest/globals';

import { eventIdOf } from '../../testing/dayFixtures';
import { makeEntry, makeNowPage, makeWallView } from '../../testing/profileFixtures';
import {
  dayChoices,
  displayRows,
  displayStatus,
  isPinned,
  pictureLabel,
  pinLabel,
  whenLabel,
  type DisplayStatusInput,
  type NowPage,
  type WallSetting,
} from '../wallFormat';

const MONDAY = '2026-11-09';
const NOW = Date.parse('2026-11-09T15:00:00Z');
const NEW_YORK = { timezone: 'America/New_York', localDate: MONDAY };

function status(lastCheckedAt: number | null, overrides: Partial<DisplayStatusInput> = {}) {
  return displayStatus({
    display: { lastCheckedAt, offline: false, changePending: false },
    pictured: true,
    phoneOffline: false,
    day: NEW_YORK,
    seniorName: 'Ruth',
    ...overrides,
  });
}

describe('whenLabel', () => {
  it.each<[WallSetting, string]>([
    [{ show: 'always' }, 'Always'],
    [{ show: 'until', date: '2026-11-13' }, 'Until Friday'],
    [{ show: 'until', date: MONDAY }, 'Until today'],
    [{ show: 'until', date: '2026-11-16' }, 'Until Nov 16'],
    [{ show: 'on', date: '2026-11-13' }, 'Friday only'],
    [{ show: 'on', date: MONDAY }, 'Today only'],
    [{ show: 'on', date: '2027-01-09' }, 'Jan 9 only'],
    [{ show: 'until', date: '2026-11-08' }, 'Ended Nov 8'],
  ])('reads %j as %s', (wall, label) => {
    expect(whenLabel(wall, MONDAY)).toBe(label);
  });
});

describe('dayChoices', () => {
  it('offers the next seven days', () => {
    expect(dayChoices(MONDAY, null).map(({ label }) => label)).toEqual([
      'Today',
      'Tomorrow',
      'Wednesday',
      'Thursday',
      'Friday',
      'Saturday',
      'Sunday',
    ]);
  });

  it('adds the chosen day when it is outside those seven', () => {
    expect(dayChoices(MONDAY, '2026-12-01').at(-1)).toEqual({
      date: '2026-12-01',
      label: 'Dec 1',
    });
    expect(dayChoices(MONDAY, '2026-11-12')).toHaveLength(7);
  });
});

describe('pins', () => {
  it.each([
    [null, false],
    [{ from: MONDAY, to: null }, true],
    [{ from: '2026-11-10', to: null }, false],
    [{ from: '2026-11-01', to: '2026-11-08' }, false],
    [{ from: '2026-11-01', to: MONDAY }, true],
  ])('%j counts today: %s', (pin, pinned) => {
    expect(isPinned(pin, MONDAY)).toBe(pinned);
  });

  it('names the last day of a pin that ends', () => {
    expect(pinLabel({ from: MONDAY, to: '2026-11-11' }, MONDAY)).toBe(
      'Keep on the Now page until Wednesday',
    );
    expect(pinLabel({ from: MONDAY, to: null }, MONDAY)).toBe('Keep on the Now page');
  });
});

describe('displayRows', () => {
  it('says which rows are on the other page and which have no room', () => {
    const ids = ['a', 'b', 'c', 'd', 'e', 'f'];
    const entries = [...ids, 'later'].map((id) =>
      makeEntry(id, { category: 'person', phone: '555-0100', wall: { show: 'always' } }),
    );
    const numbers = ['f', 'a', 'b', 'c', 'd', 'e'].map((id) => ({
      id: makeEntry(id).id,
      name: id,
      phone: '555-0100',
    }));
    const view = makeWallView({
      places: {
        a: 'now_page',
        b: 'good_to_know_page',
        c: 'good_to_know_page',
        d: 'no_room',
        e: 'no_room',
        f: 'now_page',
      },
      numbers: [
        { ...numbers[0]!, slot: 1 },
        { ...numbers[1]!, slot: 2 },
      ],
      moreNumbers: numbers.slice(2),
    });
    const noRoom = 'Not on the display: it has no room for more numbers';
    expect(displayRows(entries, view).map(({ entry, place }) => [entry.id, place])).toEqual([
      ['f', null],
      ['a', null],
      ['b', 'On the Good to know page'],
      ['c', 'On the Good to know page'],
      ['d', noRoom],
      ['e', noRoom],
      ['later', 'Not on the display today'],
    ]);
  });
});

describe('displayStatus', () => {
  const past = (lastCheckedAt: number) => ({
    display: { lastCheckedAt, offline: true, changePending: true },
  });
  const at = (iso: string): string => status(null, past(Date.parse(iso))).text;

  it('is calm while the display checks, and offline wins over a pending change', () => {
    expect(status(NOW - 10 * 60_000)).toEqual({
      text: "This is the Now page. Ruth's display checked at 9:50 AM.",
      serious: false,
    });
    expect(status(null, past(NOW - 10 * 60_000))).toEqual({
      text: "Ruth's display is offline, so Ruth still sees the page from 9:50 AM. It will catch up when it reconnects.",
      serious: true,
    });
  });

  it('names the day when the last check was not today', () => {
    expect(at('2026-11-09T13:05:00Z')).toContain('the page from 8:05 AM. It');
    expect(at('2026-11-09T04:30:00Z')).toContain('the page from 11:30 PM yesterday. It');
    expect(at('2026-11-06T13:05:00Z')).toContain('the page from 8:05 AM on Friday. It');
    expect(at('2026-10-20T12:05:00Z')).toContain('the page from 8:05 AM on Oct 20. It');
  });

  it('blames this phone, not the display, when the phone is offline', () => {
    expect(status(null, { ...past(NOW - 60 * 60_000), phoneOffline: true })).toEqual({
      text: "This phone is offline, so this may be out of date. Ruth's display last checked at 9:00 AM.",
      serious: false,
    });
  });

  it('claims nothing about a display that never checked', () => {
    expect(status(null).text).toBe(
      "Ruth's display has not connected yet. Notes and numbers will show when it does.",
    );
  });

  it('reads well without a name', () => {
    expect(status(null, { ...past(NOW - 60 * 60_000), seniorName: null }).text).toBe(
      'The display is offline, so it still shows the page from 9:00 AM. It will catch up when it reconnects.',
    );
  });
});

describe('pictureLabel', () => {
  const leaving = {
    kind: 'leaving' as const,
    eventId: eventIdOf('visit'),
    localDate: MONDAY,
    label: 'Dr. Patel',
    time: '2:00',
    leaveAt: '1:15',
    driver: 'Sarah',
    place: '45 Main Street',
    directions: [],
  };
  const words = (card: NowPage['card'], next: string | null = null) =>
    pictureLabel(makeNowPage({ card, next }));

  it('describes a visit and what comes after it', () => {
    expect(words(leaving, 'Lunch at 3:00')).toBe(
      'Picture of the Now page. Monday morning. Leave at 1:15: Dr. Patel at 2:00. Sarah is driving. 45 Main Street. Next up: Lunch at 3:00.',
    );
  });

  it('describes the steps of an outing without its time or address', () => {
    const outing = { ...leaving, driver: null, directions: ['Take the B12 bus.', 'Get off.'] };
    expect(words(outing)).toContain('Leave at 1:15: Dr. Patel. 1. Take the B12 bus. 2. Get off.');
  });

  it('says which step of a task the card is on', () => {
    const card = {
      kind: 'task' as const,
      lead: 'Still to do' as const,
      label: 'Going out',
      time: '10:00',
      pillDescription: null,
      step: { index: 1, count: 3, text: 'Take your keys' },
    };
    expect(words(card)).toContain('Still to do: Going out. Step 2 of 3: Take your keys.');
  });

  it.each([
    [true, 'Everything is done.'],
    [false, 'Nothing to do right now.'],
  ])('says the card is clear, all done %s', (allDone, text) => {
    expect(words({ kind: 'clear', allDone })).toContain(text);
  });
});
