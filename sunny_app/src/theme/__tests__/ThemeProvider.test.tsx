import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import AsyncStorage from '@react-native-async-storage/async-storage';
import React from 'react';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { ACCENT_TEXT_ON_LIGHT, PALETTE } from '../colors';
import { AccentScope, ThemeProvider, useTheme } from '../ThemeProvider';

jest.mock('@react-native-async-storage/async-storage', () =>
  jest.requireActual('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);

const STORAGE_KEY = 'sunny.theme';
const [CORE, , , GOLD] = PALETTE;

const seen = jest.fn<(theme: ReturnType<typeof useTheme>) => void>();
const renderers: ReactTestRenderer[] = [];

function Probe(): null {
  seen(useTheme());
  return null;
}

function current(): ReturnType<typeof useTheme> {
  return seen.mock.lastCall![0];
}

async function open(children = <Probe />): Promise<void> {
  await act(async () => {
    renderers.push(create(<ThemeProvider>{children}</ThemeProvider>));
  });
}

function closeAll(): void {
  act(() => renderers.splice(0).forEach((r) => r.unmount()));
}

beforeEach(async () => {
  seen.mockClear();
  await AsyncStorage.clear();
});

afterEach(closeAll);

describe('ThemeProvider', () => {
  it('restores the accent that was picked before a restart', async () => {
    await open();
    await act(async () => current().setAccentColorName(GOLD.name));
    closeAll();
    await open();
    expect(current().accentColorName).toBe(GOLD.name);
    expect(current().accentColor).toBe(GOLD.color);
  });

  it.each([
    ['an index saved by an older build', { accentColorIndex: 3, bodyFontSize: 20 }],
    ['a name that is not in the palette', { accentColorName: 'Deep Orange', bodyFontSize: 20 }],
  ])('uses the core yellow for %s and keeps the other settings', async (_case, saved) => {
    await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify(saved));
    await open();
    expect(current().accentColor).toBe(CORE.color);
    expect(current().bodyFontSize).toBe(20);
  });
});

describe('AccentScope', () => {
  it('replaces the accent below it and keeps the rest of the theme', async () => {
    await AsyncStorage.setItem(STORAGE_KEY, JSON.stringify({ cornerRadius: 20 }));
    await open(
      <AccentScope color="#123456">
        <Probe />
      </AccentScope>,
    );
    expect(current().accentColor).toBe('#123456');
    expect(current().accentTextColor).toBe(ACCENT_TEXT_ON_LIGHT);
    expect(current().cornerRadius).toBe(20);
  });
});
