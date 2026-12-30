import type { ReactNode } from 'react';
import { KeyboardAvoidingView, Platform, ScrollView, StyleSheet, Text } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { FORM_WIDTH, GRID, night, ROUNDED_FONT } from '../theme/colors';

interface FormScreenProps {
  title: string;
  subtitle?: string;
  children: ReactNode;
}

const backed = {
  paddingHorizontal: 2 * GRID,
  paddingVertical: GRID,
  borderRadius: 2 * GRID,
  overflow: 'hidden',
  backgroundColor: night.backing,
} as const;

export const formStyles = StyleSheet.create({
  title: {
    fontFamily: ROUNDED_FONT,
    fontSize: 32,
    fontWeight: '700',
    textAlign: 'center',
    color: night.text,
  },
  subtitle: {
    fontFamily: ROUNDED_FONT,
    fontSize: 20,
    textAlign: 'center',
    color: night.secondaryText,
  },
  field: { ...FORM_WIDTH, gap: 2 * GRID },
  label: {
    ...backed,
    alignSelf: 'flex-start',
    fontFamily: ROUNDED_FONT,
    fontSize: 18,
    fontWeight: '600',
    color: night.secondaryText,
  },
  error: { ...backed, fontSize: 18, textAlign: 'center', color: night.error },
  button: FORM_WIDTH,
});

const styles = StyleSheet.create({
  content: {
    flexGrow: 1,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 6 * GRID,
    paddingHorizontal: 8 * GRID,
  },
});

export function FormScreen({ title, subtitle, children }: FormScreenProps) {
  const insets = useSafeAreaInsets();
  return (
    <KeyboardAvoidingView
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      style={{ flex: 1 }}
    >
      <ScrollView
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={[
          styles.content,
          { paddingTop: insets.top + 8 * GRID, paddingBottom: insets.bottom + 8 * GRID },
        ]}
      >
        <Text accessibilityRole="header" style={formStyles.title}>
          {title}
        </Text>
        {subtitle !== undefined && <Text style={formStyles.subtitle}>{subtitle}</Text>}
        {children}
      </ScrollView>
    </KeyboardAvoidingView>
  );
}
