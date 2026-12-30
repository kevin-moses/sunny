import { afterEach, describe, expect, it, jest } from '@jest/globals';
import React from 'react';
import { StyleSheet, Text, TextInput, type TextStyle } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import EclipseView from '../../../modules/sunny-sun';
import { PairingScreen } from '../PairingScreen';
import { SignedOutFlow } from '../SignedOutFlow';
import { night } from '../../theme/colors';
import { useReduceMotion } from '../../theme/useReduceMotion';

jest.mock('../../theme/ThemeProvider');
jest.mock('../../theme/useReduceMotion', () => ({ useReduceMotion: jest.fn(() => false) }));
jest.mock('../../notifications/push', () => ({ useDiscardNotificationTaps: jest.fn() }));
jest.mock('../CaregiverSignInScreen', () => ({ CaregiverSignInScreen: () => null }));
jest.mock('../../backend/pairing', () => ({ pair: jest.fn() }));
jest.mock('../../../modules/sunny-sun', () => ({ __esModule: true, default: () => null }));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));

const renderers: ReactTestRenderer[] = [];

afterEach(() => {
  act(() => renderers.splice(0).forEach((renderer) => renderer.unmount()));
  jest.mocked(useReduceMotion).mockReturnValue(false);
});

function render(screen: React.ReactElement): ReactTestRenderer {
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(screen);
  });
  renderers.push(renderer);
  return renderer;
}

const isAnimated = (renderer: ReactTestRenderer): unknown =>
  renderer.root.findByType(EclipseView).props.animated;

function press(renderer: ReactTestRenderer, hint: string): void {
  const button = renderer.root.findAll((n) => n.props.accessibilityHint === hint)[0];
  act(() => {
    button.props.onPress();
  });
}

describe('setup screens', () => {
  it('move the eclipse on the welcome screen', () => {
    expect(isAnimated(render(<SignedOutFlow />))).toBe(true);
  });

  it('hold the eclipse still with Reduce Motion on', () => {
    jest.mocked(useReduceMotion).mockReturnValue(true);
    expect(isAnimated(render(<SignedOutFlow />))).toBe(false);
  });

  it("keep the same eclipse and hold it still on the senior's join code screen", () => {
    const renderer = render(<SignedOutFlow />);
    const before = renderer.root.findByType(EclipseView);
    press(renderer, 'Connect this phone to a family using a join code');
    expect(renderer.root.findByType(PairingScreen)).toBeTruthy();
    expect(renderer.root.findByType(EclipseView)).toBe(before);
    expect(isAnimated(renderer)).toBe(false);
  });

  it('draw the title and the typed code in the light text colour', () => {
    const { root } = render(<PairingScreen />);
    const title = root.findAllByType(Text).find((n) => n.props.accessibilityRole === 'header');
    const colour = (style: unknown): unknown => StyleSheet.flatten(style as TextStyle).color;
    expect(colour(title?.props.style)).toBe(night.text);
    expect(colour(root.findByType(TextInput).props.style)).toBe(night.text);
  });
});
