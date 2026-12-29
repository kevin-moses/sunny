import { afterEach, describe, expect, it, jest } from '@jest/globals';
import React from 'react';
import { act, create, type ReactTestInstance, type ReactTestRenderer } from 'react-test-renderer';

import { paper } from '../../phone/theme';
import { flatStyle } from '../../testing/flatStyle';
import { colors } from '../../theme/colors';
import { ThemeProvider } from '../../theme/ThemeProvider';
import { ConversationScreen } from '../ConversationScreen';

const mockBars = jest.fn();

jest.mock('@react-native-async-storage/async-storage', () =>
  jest.requireActual('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);
jest.mock('@livekit/react-native', () => ({
  BarVisualizer: (props: { barCount: number; options: { barColor: string } }) => {
    mockBars(props.barCount, props.options.barColor);
    return null;
  },
}));
jest.mock('expo-symbols', () => ({ SymbolView: () => null }));
jest.mock('react-native-safe-area-context', () => ({
  useSafeAreaInsets: () => ({ top: 0, bottom: 0, left: 0, right: 0 }),
}));
jest.mock('../voiceContext', () => ({
  useVoice: () => ({ disconnect: jest.fn() }),
  useConversation: () => ({
    messages: [{ id: 'm1', type: 'userTranscript', message: 'What day is it?' }],
    agentAudioTrack: {},
    agentState: 'speaking',
    agentJoined: true,
    isMicrophoneEnabled: true,
    toggleMicrophone: jest.fn(),
    sendChat: jest.fn(),
  }),
}));

let renderer: ReactTestRenderer;

afterEach(() => {
  act(() => renderer.unmount());
});

function button(label: string): ReactTestInstance {
  return renderer.root.find(
    (n) => n.props.accessibilityLabel === label && typeof n.props.onPress === 'function',
  );
}

describe('ConversationScreen', () => {
  it('draws the voice bars, the toggled control, Send and the bubble in the Talk colour', async () => {
    await act(async () => {
      renderer = create(
        <ThemeProvider>
          <ConversationScreen />
        </ThemeProvider>,
      );
    });
    expect(mockBars).toHaveBeenCalledWith(5, paper.talk);

    act(() => button('Switch to text').props.onPress());

    expect(flatStyle(button('Switch to voice'))).toMatchObject({
      backgroundColor: paper.talk,
      borderColor: colors.text,
    });
    expect(flatStyle(button('Send message')).backgroundColor).toBe(paper.talk);
    const bubble = renderer.root.find(
      (n) =>
        n.props.accessibilityLabel === 'You said: What day is it?' &&
        (n.type as unknown) === 'View',
    );
    const tints = bubble
      .findAll((n) => (n.type as unknown) === 'View')
      .map((n) => String(flatStyle(n).backgroundColor));
    expect(tints.some((tint) => tint.startsWith(paper.talk))).toBe(true);
  });
});
