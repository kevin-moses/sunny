import type { ReactNode } from 'react';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';

import { toBackendError } from '../backend/api';
import { colors } from '../theme/colors';
import { type } from '../theme/typography';
import { SectionTitle } from './CaregiverComponents';

export interface Loaded<T> {
  data: T | undefined;
  error: string | null;
}

export function loaded<T>(result: {
  data: T | undefined;
  status: string;
  error?: unknown;
}): Loaded<T> {
  return {
    data: result.data,
    error: result.status === 'error' ? toBackendError(result.error).message : null,
  };
}

export function EmptyLine({ text }: { text: string }) {
  return <Text style={[type.callout, styles.emptyLine]}>{text}</Text>;
}

export function Section<T>({
  title,
  state,
  children,
  form,
}: {
  title: string;
  state: Loaded<T>;
  children: (data: T) => ReactNode;
  form: ReactNode;
}) {
  let body: ReactNode;
  if (state.data !== undefined) {
    body = children(state.data);
  } else if (state.error !== null) {
    body = <Text style={[type.callout, styles.errorLine]}>{state.error}</Text>;
  } else {
    body = <ActivityIndicator color={colors.secondaryText} style={styles.spinner} />;
  }
  return (
    <View style={styles.section}>
      <SectionTitle text={title} />
      <View style={styles.card}>
        {body}
        {form}
      </View>
    </View>
  );
}

export function ListSection<T extends unknown[]>({
  title,
  state,
  emptyText,
  children,
  form,
}: {
  title: string;
  state: Loaded<T>;
  emptyText: string;
  children: (data: T) => ReactNode;
  form: ReactNode;
}) {
  return (
    <Section title={title} state={state} form={form}>
      {(data) => (data.length === 0 ? <EmptyLine text={emptyText} /> : children(data))}
    </Section>
  );
}

const styles = StyleSheet.create({
  section: { gap: 12 },
  card: { gap: 4, padding: 8, borderRadius: 18, backgroundColor: colors.overlayMedium },
  emptyLine: { color: colors.secondaryText, paddingHorizontal: 12, paddingVertical: 8 },
  errorLine: { color: colors.seriousForeground, paddingHorizontal: 12, paddingVertical: 8 },
  spinner: { paddingVertical: 12 },
});
