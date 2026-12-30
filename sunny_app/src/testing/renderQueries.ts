import { Text, TextInput } from 'react-native';
import type { ReactTestInstance, ReactTestRenderer } from 'react-test-renderer';

export function textsIn(node: ReactTestInstance): string[] {
  return node
    .findAllByType(Text)
    .map((t) => [t.props.children].flat().join(''))
    .filter((text) => text !== '');
}

export function inputLabelled(renderer: ReactTestRenderer, label: string): ReactTestInstance {
  return renderer.root.find((n) => n.type === TextInput && n.props.accessibilityLabel === label);
}
