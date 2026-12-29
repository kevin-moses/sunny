import { StyleSheet, type StyleProp, type ViewStyle } from 'react-native';
import type { ReactTestInstance } from 'react-test-renderer';

type PressableStyle =
  StyleProp<ViewStyle> | ((state: { pressed: boolean }) => StyleProp<ViewStyle>);

export function flatStyle(node: ReactTestInstance): ViewStyle {
  const style = node.props.style as PressableStyle;
  return StyleSheet.flatten(typeof style === 'function' ? style({ pressed: false }) : style) ?? {};
}
