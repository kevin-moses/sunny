import { StatusBar } from 'expo-status-bar';
import type { ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';

import EclipseView from '../../modules/sunny-sun';
import { night } from '../theme/colors';
import { useReduceMotion } from '../theme/useReduceMotion';

interface EclipseBackdropProps {
  still?: boolean;
  children: ReactNode;
}

export function EclipseBackdrop({ still = false, children }: EclipseBackdropProps) {
  const reduceMotion = useReduceMotion();
  return (
    <View style={styles.backdrop}>
      <StatusBar style="light" />
      <EclipseView animated={!still && !reduceMotion} style={StyleSheet.absoluteFill} />
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: night.ground },
});
