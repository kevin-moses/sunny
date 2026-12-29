import { describe, expect, it } from '@jest/globals';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { paper } from '../../phone/theme';
import { ACCENT_TEXT_ON_LIGHT, BACKGROUND, night, PALETTE } from '../colors';

const APP_ROOT = join(__dirname, '../../..');
const READABLE_TEXT = 4.5;
const READABLE_GRAPHIC = 3;

const byteAt = (hex: string, start: number): number => parseInt(hex.slice(start, start + 2), 16);

function luminance(hex: string): number {
  const [red, green, blue] = [1, 3, 5].map((start) => {
    const channel = byteAt(hex, start) / 255;
    return channel <= 0.04045 ? channel / 12.92 : ((channel + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
}

function contrast(a: string, b: string): number {
  const [dark, light] = [luminance(a), luminance(b)].sort((x, y) => x - y);
  return (light + 0.05) / (dark + 0.05);
}

describe('accent palette', () => {
  it('offers four entries that differ in name and colour', () => {
    expect(new Set(PALETTE.map((entry) => entry.name)).size).toBe(4);
    expect(new Set(PALETTE.map((entry) => entry.color)).size).toBe(4);
  });

  it.each(PALETTE)('$name is too faint to be text or an icon on the background', ({ color }) => {
    expect(contrast(color, BACKGROUND)).toBeLessThan(READABLE_GRAPHIC);
  });

  it('has an accent text colour that reads on the background', () => {
    expect(contrast(ACCENT_TEXT_ON_LIGHT, BACKGROUND)).toBeGreaterThanOrEqual(READABLE_TEXT);
  });
});

describe('text on the setup screens', () => {
  function behindBacking(hex: string): string {
    const uncovered = 1 - byteAt(night.backing, 7) / 255;
    const mixed = [1, 3, 5].map((start) => Math.round(byteAt(hex, start) * uncovered));
    return `#${mixed.map((value) => value.toString(16).padStart(2, '0')).join('')}`;
  }

  it.each(['text', 'secondaryText', 'error'] as const)(
    '%s reads over the brightest part of the sun',
    (name) => {
      expect(contrast(night[name], behindBacking(BACKGROUND))).toBeGreaterThanOrEqual(
        READABLE_TEXT,
      );
    },
  );

  it.each(['placeholder', 'outline'] as const)('%s reads on the black ground', (name) => {
    expect(contrast(night[name], night.ground)).toBeGreaterThanOrEqual(READABLE_TEXT);
  });
});

describe('colours repeated outside TypeScript', () => {
  it('the widget draws "now" in the same yellow as the app', () => {
    const swift = readFileSync(join(APP_ROOT, 'targets/SunnyWidget/WidgetStyle.swift'), 'utf8');
    const hex = /static let nowYellow = Color\(hex: 0x([0-9A-Fa-f]{6})\)/.exec(swift)?.[1];
    expect(`#${hex}`).toBe(paper.now);
  });

  it('the splash screen has the background colour of the app', () => {
    const config = JSON.parse(readFileSync(join(APP_ROOT, 'app.json'), 'utf8')) as {
      expo: { splash: { backgroundColor: string } };
    };
    expect(config.expo.splash.backgroundColor).toBe(BACKGROUND);
  });
});
