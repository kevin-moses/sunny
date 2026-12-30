import { afterEach, describe, expect, it, jest } from '@jest/globals';
import React, { type ReactElement } from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { flatStyle } from '../../testing/flatStyle';
import { ACCENT_TEXT_ON_LIGHT } from '../../theme/colors';
import { CATEGORY_OPTIONS, ChipGroup } from '../AboutComponents';
import { CalendarCard } from '../CaregiverComponents';
import { CaregiverTabBar } from '../CaregiverTabBar';
import type { WeekStripDay } from '../format';

jest.mock('../../theme/ThemeProvider');
jest.mock('expo-symbols', () => ({ SymbolView: () => null }));
jest.mock('../../backend/api', () => ({ callMutation: jest.fn() }));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

const WEEK: WeekStripDay[] = ['28', '29', '30'].map((dayOfMonth, index) => ({
  localDate: `2026-12-${dayOfMonth}`,
  weekdayShort: 'Day',
  dayOfMonth,
  isToday: index === 0,
  hasMarker: false,
  accessibilityLabel: `December ${dayOfMonth}`,
}));

const renderers: ReactTestRenderer[] = [];

afterEach(() => {
  act(() => renderers.splice(0).forEach((r) => r.unmount()));
});

function outlined(element: ReactElement, role: 'radio' | 'tab' | 'button'): boolean[][] {
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(element);
  });
  renderers.push(renderer);
  return renderer.root
    .findAll((n) => n.props.accessibilityRole === role && typeof n.props.onPress === 'function')
    .map((n) => [
      n.props.accessibilityState.selected as boolean,
      flatStyle(n).borderColor === ACCENT_TEXT_ON_LIGHT,
    ]);
}

describe('selected cues', () => {
  it.each([
    [
      'the About category chip',
      'radio' as const,
      <ChipGroup key="chips" options={CATEGORY_OPTIONS} value="other" onChange={() => undefined} />,
    ],
    [
      'the tab bar',
      'tab' as const,
      <CaregiverTabBar key="tabs" active="chat" onChange={() => undefined} aboutLabel="About" />,
    ],
    [
      'the week strip',
      'button' as const,
      <CalendarCard
        key="week"
        todayLocalDate="2026-12-28"
        days={WEEK}
        selectedDate="2026-12-29"
        onSelect={() => undefined}
      />,
    ],
  ])('%s outlines only the selected item in the accent text colour', (_name, role, element) => {
    const items = outlined(element, role);
    expect(items.filter(([selected]) => selected)).toHaveLength(1);
    expect(items.every(([selected, outline]) => selected === outline)).toBe(true);
  });
});
