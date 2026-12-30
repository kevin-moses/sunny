import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { getFunctionName } from 'convex/server';
import { ConvexError } from 'convex/values';
import React from 'react';
import { Image, StyleSheet, Text, TextInput } from 'react-native';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';

import { callAction, callMutation } from '../../backend/api';
import { useQueryWithStatus } from '../../backend/convex';
import type { DayViewState } from '../../day/useDayView';
import { flatStyle } from '../../testing/flatStyle';
import { makeDay } from '../../testing/dayFixtures';
import { makeEntry, makeNowPage, makeWallView } from '../../testing/profileFixtures';
import { inputLabelled, textsIn } from '../../testing/renderQueries';
import type { ProfileEntry } from '../aboutFormat';
import { CaregiverAboutScreen } from '../CaregiverAboutScreen';
import { UNDO_TOAST_MS } from '../useUndoToast';
import type { NowPage, WallView } from '../wallFormat';

jest.mock('../../backend/convex', () => ({ convex: {}, useQueryWithStatus: jest.fn() }));

jest.mock('../../backend/api', () => ({
  ...jest.requireActual<typeof import('../../backend/api')>('../../backend/api'),
  callAction: jest.fn(),
  callMutation: jest.fn(),
}));

jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

jest.mock('expo-symbols', () => ({ SymbolView: () => null }));

jest.mock('../../theme/ThemeProvider');

jest.mock('../../theme/useReduceMotion', () => ({ useReduceMotion: () => true }));

const mockQuery = useQueryWithStatus as unknown as jest.Mock<
  (ref: unknown, args: unknown) => unknown
>;
const mockMutation = callMutation as unknown as jest.Mock<(...a: unknown[]) => Promise<unknown>>;
const mockAction = callAction as unknown as jest.Mock<(...a: unknown[]) => Promise<unknown>>;

const NOW = Date.parse('2026-11-09T10:00:00Z');
const MINUTE = 60_000;

function pngOf(width: number, height: number): ArrayBuffer {
  const view = new DataView(new ArrayBuffer(24));
  view.setUint32(16, width);
  view.setUint32(20, height);
  return view.buffer;
}

function preview(page: NowPage) {
  return { png: pngOf(960, 680), page };
}

const ELEVATOR = makeEntry('elevator', {
  name: 'The elevator is broken',
  details: 'Use the stairs',
  wall: { show: 'until', date: '2026-11-13' },
});
const SARAH = makeEntry('sarah', {
  category: 'person',
  name: 'Sarah',
  phone: '718-555-0142',
  wall: { show: 'always' },
});
const PLUMBER = makeEntry('plumber', {
  name: 'The plumber comes',
  wall: { show: 'on', date: '2026-11-12' },
});
const LIBRARY = makeEntry('library', { category: 'place', name: 'Library' });

const CHECKED = { kind: 'up_to_date' as const, lastCheckedAt: NOW - MINUTE };

const PAGE = makeNowPage({
  card: {
    kind: 'task',
    lead: 'Now',
    label: 'Morning pills',
    time: '9:30',
    pillDescription: '2 small white pills',
    step: null,
  },
  next: 'Lunch at 12:30',
  notes: ['The elevator is broken.'],
  numbers: [{ id: SARAH.id, name: 'Sarah', phone: '718-555-0142', slot: 1 }],
});

function wallView(overrides: Partial<WallView> = {}): WallView {
  return makeWallView({
    display: CHECKED,
    notes: [
      {
        id: ELEVATOR.id,
        line: 'The elevator is broken.',
        full: 'The elevator is broken. Use the stairs.',
      },
    ],
    numbers: PAGE.numbers,
    places: { [ELEVATOR.id]: 'now_page', [SARAH.id]: 'now_page' },
    nowPage: PAGE,
    ...overrides,
  });
}

let entries: ProfileEntry[];
let view: WallView | undefined;
const mounted: ReactTestRenderer[] = [];

interface ScreenOptions {
  canEdit?: boolean;
  active?: boolean;
  dayView?: Partial<DayViewState>;
}

function screen({ canEdit = true, active = true, dayView = {} }: ScreenOptions = {}) {
  return (
    <CaregiverAboutScreen
      householdId={'h1' as never}
      dayView={{
        day: makeDay({ seniorPreferredName: 'Ruth' }),
        agenda: [],
        errorMessage: null,
        isOffline: false,
        ...dayView,
      }}
      canEdit={canEdit}
      active={active}
    />
  );
}

async function render(options?: ScreenOptions): Promise<ReactTestRenderer> {
  let renderer!: ReactTestRenderer;
  await act(async () => {
    renderer = create(screen(options));
  });
  mounted.push(renderer);
  return renderer;
}

async function rerender(renderer: ReactTestRenderer, options?: ScreenOptions): Promise<void> {
  await act(async () => renderer.update(screen(options)));
}

function pressables(renderer: ReactTestRenderer, label: string): ReactTestInstance[] {
  return renderer.root.findAll(
    (n) =>
      typeof n.props.onPress === 'function' &&
      n.props.accessibilityRole !== undefined &&
      (n.props.accessibilityLabel === label ||
        (n.props.accessibilityLabel === undefined &&
          n.findAllByType(Text).some((t) => t.props.children === label))),
    { deep: false },
  );
}

async function press(renderer: ReactTestRenderer, label: string): Promise<void> {
  await act(async () => {
    pressables(renderer, label)[0]!.props.onPress();
  });
}

async function typeAndLeave(
  renderer: ReactTestRenderer,
  label: string,
  text: string,
): Promise<void> {
  await act(async () => {
    const field = inputLabelled(renderer, label);
    field.props.onChangeText(text);
    field.props.onBlur({});
  });
}

function mutations(): [string, unknown][] {
  return mockMutation.mock.calls.map(([ref, args]) => [getFunctionName(ref as never), args]);
}

const openShowControls = (renderer: ReactTestRenderer, name: string, label: string) =>
  press(renderer, `When ${name} shows: ${label}`);

describe('the display section of the About tab', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(NOW);
    entries = [LIBRARY, PLUMBER, SARAH, ELEVATOR];
    view = wallView();
    mockMutation.mockReset().mockResolvedValue(null);
    mockAction.mockReset().mockResolvedValue(preview(PAGE));
    const empty = { facts: [], olderUnverified: 0 };
    mockQuery.mockReset().mockImplementation((ref, args) => {
      if (args === 'skip') return { status: 'pending', data: undefined, error: undefined };
      const name = getFunctionName(ref as never);
      const data =
        name === 'profile:listEntries'
          ? entries
          : name === 'wall:view'
            ? view
            : name === 'profile:listMemory'
              ? empty
              : [];
      return { status: data === undefined ? 'pending' : 'success', data, error: undefined };
    });
  });

  afterEach(() => {
    act(() => mounted.splice(0).forEach((r) => r.unmount()));
    jest.useRealTimers();
  });

  describe('picture and status', () => {
    it('shows the Now page in its own shape and says in words what is on it', async () => {
      const r = await render();
      const image = r.root.findByType(Image);
      expect(image.props.source.uri).toMatch(/^data:image\/png;base64,/);
      expect(StyleSheet.flatten(image.props.style)).toMatchObject({
        aspectRatio: 960 / 680,
        borderRadius: 10,
      });
      expect(image.props.accessibilityLabel).toBe(
        'Picture of the Now page. Monday morning. Now: Morning pills, 9:30. 2 small white pills. Next up: Lunch at 12:30. Good to know: The elevator is broken. Phone numbers: Sarah, 718-555-0142.',
      );
      expect(textsIn(r.root)).toContain("On Ruth's display");
      expect(textsIn(r.root)).toContain("This is the Now page. Ruth's display checked at 9:59 AM.");
    });

    it('says the display is offline in the serious colour', async () => {
      view = wallView({
        display: { kind: 'offline', lastCheckedAt: NOW - 115 * MINUTE, hasLatest: false },
      });
      const r = await render();
      const line =
        "Ruth's display is offline. It last checked at 8:05 AM, and its pages may not be on the screen now. It will catch up when it reconnects.";
      const status = r.root.findAllByType(Text).find((t) => t.props.children === line)!;
      expect(StyleSheet.flatten(status.props.style).color).toBe('#DB1B06');
    });

    it('shows no picture and says no display is paired', async () => {
      view = wallView({ display: { kind: 'none' } });
      const r = await render();
      expect(r.root.findAllByType(Image)).toHaveLength(0);
      expect(mockAction).not.toHaveBeenCalled();
      expect(textsIn(r.root)).toContain(
        'No display is paired. Notes and numbers will show once one is.',
      );
      expect(textsIn(r.root)).toContain('The plumber comes');
    });

    it('says a change may not have arrived until the display checks again', async () => {
      view = wallView({ display: { ...CHECKED, kind: 'change_pending' } });
      const r = await render();
      expect(textsIn(r.root)).toContain(
        "This is the Now page. Ruth's display may not have the latest change yet. It last checked at 9:59 AM.",
      );
      view = wallView({ display: { ...CHECKED, lastCheckedAt: NOW } });
      await rerender(r);
      expect(textsIn(r.root)).toContain(
        "This is the Now page. Ruth's display checked at 10:00 AM.",
      );
    });

    it('does not call the display offline from an answer that is itself old', async () => {
      const r = await render();
      view = undefined;
      await act(async () => {
        jest.advanceTimersByTime(30 * MINUTE);
      });
      await rerender(r);
      expect(textsIn(r.root)).toContain("This is the Now page. Ruth's display checked at 9:59 AM.");
    });

    it('fetches the picture again only when the content changes', async () => {
      const r = await render();
      expect(mockAction).toHaveBeenCalledTimes(1);
      view = wallView({ display: { ...CHECKED, lastCheckedAt: NOW }, moreNumbers: [] });
      await rerender(r);
      await act(async () => {
        jest.advanceTimersByTime(5 * MINUTE);
      });
      await rerender(r, {
        dayView: {
          day: makeDay({ seniorPreferredName: 'Ruth', localNow: '2026-11-09T10:05' }),
        },
      });
      expect(mockAction).toHaveBeenCalledTimes(1);

      const bare = makeNowPage();
      let draw!: (value: unknown) => void;
      mockAction.mockReturnValue(new Promise((resolve) => (draw = resolve)));
      view = wallView({ nowPage: bare, nowTag: 'bare' });
      await rerender(r);
      expect(mockAction).toHaveBeenCalledTimes(2);
      const label = () => r.root.findByType(Image).props.accessibilityLabel;
      expect(label()).toContain('Morning pills');
      await act(async () => draw(preview(bare)));
      expect(label()).toBe('Picture of the Now page. Monday morning. Nothing to do right now.');
    });

    it('fetches the picture again when only its icon or its size changed', async () => {
      const r = await render();
      expect(mockAction).toHaveBeenCalledTimes(1);
      view = wallView({ nowTag: 'other icon' });
      await rerender(r);
      expect(mockAction).toHaveBeenCalledTimes(2);
      await rerender(r);
      expect(mockAction).toHaveBeenCalledTimes(2);
    });

    it('leaves out of the words what the picture had no room for', async () => {
      mockAction.mockResolvedValue(preview({ ...PAGE, next: null }));
      const r = await render();
      expect(r.root.findByType(Image).props.accessibilityLabel).not.toContain('Next up');
    });

    it('waits for the tab to be on screen before it fetches', async () => {
      const r = await render({ active: false });
      const wallArgs = () =>
        mockQuery.mock.calls
          .filter(([ref]) => getFunctionName(ref as never) === 'wall:view')
          .map(([, args]) => args);
      expect(new Set(wallArgs())).toEqual(new Set(['skip']));
      expect(mockAction).not.toHaveBeenCalled();
      await rerender(r, { active: true });
      expect(mockAction).toHaveBeenCalledTimes(1);
      await rerender(r, { active: false });
      expect(wallArgs().at(-1)).toBe('skip');
      expect(r.root.findAllByType(Image)).toHaveLength(1);
      await rerender(r, { active: true });
      expect(mockAction).toHaveBeenCalledTimes(1);
    });

    it('offers a retry when the picture fails, with the rows still there', async () => {
      mockAction.mockRejectedValueOnce(new Error('Network request failed'));
      const r = await render();
      expect(textsIn(r.root)).toContain('Could not load the picture.');
      expect(textsIn(r.root)).toContain("Ruth's display checked at 9:59 AM.");
      expect(pressables(r, 'Note: The elevator is broken')).toHaveLength(1);
      await press(r, 'Load the picture again');
      expect(r.root.findAllByType(Image)).toHaveLength(1);
    });
  });

  describe('rows', () => {
    it('lists the wall in its order, then what is not shown today', async () => {
      const r = await render();
      const labels = r.root
        .findAll(
          (n) =>
            typeof n.props.onPress === 'function' &&
            /^When .* shows: /.test(String(n.props.accessibilityLabel)),
          { deep: false },
        )
        .map((n) => n.props.accessibilityLabel);
      expect(labels).toEqual([
        'When The elevator is broken shows: Until Friday',
        'When Sarah shows: Always',
        'When The plumber comes shows: Thursday only',
      ]);
      expect(textsIn(r.root)).toContain('Not on the display today');
      expect(textsIn(r.root)).toContain("Ruth's display: Always");
    });

    it('edits only the copy that was tapped and saves the number on blur', async () => {
      const r = await render();
      await press(r, 'Phone number for Sarah: 718-555-0142');
      const fields = r.root.findAll(
        (n) => n.type === TextInput && n.props.accessibilityLabel === 'Phone number for Sarah',
      );
      expect(fields).toHaveLength(1);
      await typeAndLeave(r, 'Phone number for Sarah', '718-555-0199');
      expect(mutations()).toEqual([
        ['profile:updateEntry', { householdId: 'h1', entryId: 'sarah', phone: '718-555-0199' }],
      ]);
      expect(pressables(r, 'Keep on the Now page')).toHaveLength(1);
    });

    it('keeps what was typed when the save fails and shows the reason', async () => {
      const reason = 'A phone number needs 3 to 15 digits';
      mockMutation.mockRejectedValueOnce(new ConvexError({ code: 'invalid', message: reason }));
      const r = await render();
      await press(r, 'Phone number for Sarah: 718-555-0142');
      await typeAndLeave(r, 'Phone number for Sarah', '71');
      expect(textsIn(r.root)).toContain(reason);
      expect(textsIn(r.root)).toContain('Unsaved edit. Tap the text to see it.');
      await press(r, 'Phone number for Sarah: 718-555-0142');
      expect(inputLabelled(r, 'Phone number for Sarah').props.defaultValue).toBe('71');
    });

    it('saves a date only once a day is chosen', async () => {
      const r = await render();
      await openShowControls(r, 'Sarah', 'Always');
      await press(r, 'Until a date');
      expect(mutations()).toEqual([]);
      await press(r, 'Wednesday');
      expect(mutations()).toEqual([
        [
          'profile:updateEntry',
          { householdId: 'h1', entryId: 'sarah', wall: { show: 'until', date: '2026-11-11' } },
        ],
      ]);
    });

    it('sends one day and always, and nothing for the setting it already has', async () => {
      const r = await render();
      await openShowControls(r, 'The elevator is broken', 'Until Friday');
      await press(r, 'Friday');
      expect(mutations()).toEqual([]);
      await press(r, 'One day');
      await press(r, 'Today');
      await press(r, 'Always');
      expect(mutations().map(([, args]) => (args as { wall: unknown }).wall)).toEqual([
        { show: 'on', date: '2026-11-09' },
        { show: 'always' },
      ]);
    });

    it('pins a number from today, and clears the pin when it is on', async () => {
      const r = await render();
      await openShowControls(r, 'Sarah', 'Always');
      await press(r, 'Keep on the Now page');
      entries = [{ ...SARAH, nowPin: { from: '2026-11-09', to: null } }];
      await rerender(r);
      expect(pressables(r, 'Keep on the Now page')[0]!.props.accessibilityState.checked).toBe(true);
      await press(r, 'Keep on the Now page');
      expect(mutations()).toEqual([
        [
          'profile:updateEntry',
          { householdId: 'h1', entryId: 'sarah', nowPin: { from: '2026-11-09', to: null } },
        ],
        ['profile:updateEntry', { householdId: 'h1', entryId: 'sarah', nowPin: null }],
      ]);
    });

    it('leaves the pin out of every other change', async () => {
      entries = [{ ...SARAH, nowPin: { from: '2026-11-09', to: null } }];
      const r = await render();
      await openShowControls(r, 'Sarah', 'Always');
      await press(r, 'One day');
      await press(r, 'Today');
      expect(mutations()[0]![1]).not.toHaveProperty('nowPin');
    });

    it('offers no pin for a note', async () => {
      const r = await render();
      await openShowControls(r, 'The elevator is broken', 'Until Friday');
      expect(pressables(r, 'Keep on the Now page')).toHaveLength(0);
    });

    it('gives the chips a 44 pt target that wraps', async () => {
      const r = await render();
      await openShowControls(r, 'Sarah', 'Always');
      const chip = pressables(r, 'Until a date')[0]!;
      expect(flatStyle(chip).minHeight).toBeGreaterThanOrEqual(44);
      const group = r.root.findAll((n) => n.props.accessibilityLabel === 'When Sarah shows')[0]!;
      expect(flatStyle(group).flexWrap).toBe('wrap');
    });
  });

  describe('taking off and putting on', () => {
    it('saves an open edit, takes the entry off, and Undo restores its days and pin', async () => {
      const pin = { from: '2026-11-08', to: null };
      entries = [{ ...SARAH, nowPin: pin }];
      const r = await render();
      await press(r, 'Name: Sarah');
      act(() => inputLabelled(r, 'Name').props.onChangeText('Sarah Lee'));
      await press(r, 'Not shown');
      expect(textsIn(r.root)).toContain("Taken off Ruth's display");
      await press(r, 'Undo');
      expect(mutations().map(([, args]) => args)).toEqual([
        { householdId: 'h1', entryId: 'sarah', name: 'Sarah Lee' },
        { householdId: 'h1', entryId: 'sarah', wall: null },
        { householdId: 'h1', entryId: 'sarah', wall: { show: 'always' }, nowPin: pin },
      ]);
      expect(textsIn(r.root)).not.toContain("Taken off Ruth's display");
    });

    it('offers no Undo when taking it off fails', async () => {
      const r = await render();
      await openShowControls(r, 'Sarah', 'Always');
      mockMutation.mockRejectedValueOnce(new Error('Network request failed'));
      await press(r, 'Not shown');
      expect(textsIn(r.root)).not.toContain("Taken off Ruth's display");
      expect(textsIn(r.root)).toContain('Could not reach Sunny. Check the internet connection.');
    });

    it('still has Show on display after the Undo is gone', async () => {
      const r = await render();
      await openShowControls(r, 'Sarah', 'Always');
      await press(r, 'Not shown');
      entries = [{ ...SARAH, wall: null }];
      await act(async () => {
        jest.advanceTimersByTime(UNDO_TOAST_MS);
      });
      await rerender(r);
      expect(textsIn(r.root)).not.toContain("Taken off Ruth's display");
      await press(r, 'Show Sarah on the display');
      expect(mutations().at(-1)).toEqual([
        'profile:updateEntry',
        { householdId: 'h1', entryId: 'sarah', wall: { show: 'always' } },
      ]);
    });

    it('adds a note with its details', async () => {
      mockMutation.mockResolvedValue({ created: true, same: true, confirmed: false });
      const r = await render();
      act(() => {
        inputLabelled(r, 'Note, for example The elevator is broken').props.onChangeText(
          'Trash tonight',
        );
      });
      await press(r, 'Add to display');
      expect(mutations()).toEqual([
        [
          'profile:addEntry',
          {
            householdId: 'h1',
            category: 'other',
            name: 'Trash tonight',
            details: undefined,
            wall: { show: 'always' },
          },
        ],
      ]);
    });

    it('adds a number under the chosen kind of entry', async () => {
      mockMutation.mockResolvedValue({ created: true, same: true, confirmed: false });
      const r = await render();
      await press(r, 'Phone number');
      await press(r, 'Doctor');
      act(() => {
        inputLabelled(r, 'Whose number, for example Dr. Patel').props.onChangeText('Dr. Patel');
      });
      expect(pressables(r, 'Add to display')[0]!.props.accessibilityState.disabled).toBe(true);
      act(() => inputLabelled(r, 'Phone number').props.onChangeText('718-555-0177'));
      await press(r, 'Add to display');
      expect(mutations()[0]![1]).toEqual({
        householdId: 'h1',
        category: 'doctor',
        name: 'Dr. Patel',
        phone: '718-555-0177',
        wall: { show: 'always' },
      });
    });
  });

  it('shows a viewer everything with nothing to press or type', async () => {
    const r = await render({ canEdit: false });
    const shown = textsIn(r.root);
    for (const text of ['The elevator is broken', 'Until Friday', '718-555-0142', 'Always']) {
      expect(shown).toContain(text);
    }
    expect(r.root.findAllByType(TextInput)).toHaveLength(0);
    expect(shown).not.toContain('Show on display');
    expect(r.root.findAll((n) => typeof n.props.onPress === 'function')).toHaveLength(0);
  });
});
