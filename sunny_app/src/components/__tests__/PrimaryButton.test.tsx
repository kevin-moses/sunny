import { afterEach, describe, expect, it, jest } from '@jest/globals';
import React from 'react';
import { StyleSheet, Text, type TextStyle, type ViewStyle } from 'react-native';
import { act, create, type ReactTestRenderer } from 'react-test-renderer';

import { flatStyle } from '../../testing/flatStyle';
import { ACCENT_TEXT_ON_LIGHT, PALETTE } from '../../theme/colors';
import { PrimaryButton } from '../PrimaryButton';

jest.mock('../../theme/ThemeProvider');

const renderers: ReactTestRenderer[] = [];

afterEach(() => {
  act(() => renderers.splice(0).forEach((r) => r.unmount()));
});

function look(props: Partial<React.ComponentProps<typeof PrimaryButton>>): {
  button: ViewStyle;
  label: TextStyle;
} {
  let renderer!: ReactTestRenderer;
  act(() => {
    renderer = create(<PrimaryButton label="Save" onPress={() => undefined} {...props} />);
  });
  renderers.push(renderer);
  const pressable = renderer.root.find((n) => typeof n.props.style === 'function');
  return {
    button: flatStyle(pressable),
    label: StyleSheet.flatten(renderer.root.findByType(Text).props.style as TextStyle),
  };
}

describe('PrimaryButton', () => {
  it('draws an outline button in the accent text colour', () => {
    const { button, label } = look({ variant: 'outline' });
    expect(button.borderColor).toBe(ACCENT_TEXT_ON_LIGHT);
    expect(label.color).toBe(ACCENT_TEXT_ON_LIGHT);
  });

  it('draws an outline button in its own tone when it has one', () => {
    const { button, label } = look({ variant: 'outline', tone: '#123456' });
    expect(button.borderColor).toBe('#123456');
    expect(label.color).toBe('#123456');
  });

  it('fills a solid button with the accent', () => {
    expect(look({}).button.backgroundColor).toBe(PALETTE[0].color);
  });
});
