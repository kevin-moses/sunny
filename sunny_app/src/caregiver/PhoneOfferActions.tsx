import { StyleSheet, Text, View } from 'react-native';

import { callMutation, toBackendError } from '../backend/api';
import { api } from '../backend/convexApi';
import { PrimaryButton } from '../components/PrimaryButton';
import { useBusyAction } from '../components/useBusyAction';
import { colors } from '../theme/colors';
import { type } from '../theme/typography';
import type { PhoneOffer } from './format';

export const USE_NEW_LABEL = 'Use the new number';

export const KEEP_OLD_LABEL = 'Keep the old one';

export const USE_LABEL = 'Use this number';

export const NOT_NOW_LABEL = 'Not now';

export const UNDO_LABEL = 'Undo';

export function PhoneOfferActions({ offer }: { offer: PhoneOffer }) {
  const { busy, message, setMessage, run } = useBusyAction((e) => toBackendError(e).message);
  const { id: offerId, action, replaces } = offer;

  const decide = (use: boolean): Promise<void> =>
    run(async () => {
      const { refused } = await callMutation(api.phoneOffers.decide, { offerId, use });
      setMessage(refused);
    });

  const undo = (): Promise<void> =>
    run(async () => {
      const { refused } = await callMutation(api.phoneOffers.undo, { offerId });
      setMessage(refused);
    });

  if (action === null && message === null) return null;
  return (
    <View style={styles.block}>
      {message !== null && (
        <Text accessibilityRole="alert" style={[type.callout, styles.message]}>
          {message}
        </Text>
      )}
      {action === 'decide' && (
        <View style={styles.row}>
          <PrimaryButton
            compact
            label={replaces ? USE_NEW_LABEL : USE_LABEL}
            disabled={busy}
            onPress={() => decide(true)}
          />
          <PrimaryButton
            compact
            variant="outline"
            label={replaces ? KEEP_OLD_LABEL : NOT_NOW_LABEL}
            disabled={busy}
            onPress={() => decide(false)}
          />
        </View>
      )}
      {action === 'undo' && (
        <PrimaryButton
          compact
          variant="outline"
          label={UNDO_LABEL}
          disabled={busy}
          onPress={undo}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  block: { gap: 8, paddingBottom: 8 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  message: { color: colors.seriousForeground },
});
