import { useState } from 'react';

import { EclipseBackdrop } from '../components/EclipseBackdrop';
import { useDiscardNotificationTaps } from '../notifications/push';
import { CaregiverSignInScreen } from './CaregiverSignInScreen';
import { PairingScreen } from './PairingScreen';
import { WelcomeScreen } from './WelcomeScreen';

type SignedOutScreen = 'welcome' | 'caregiver' | 'device';

export function SignedOutFlow() {
  const [screen, setScreen] = useState<SignedOutScreen>('welcome');
  useDiscardNotificationTaps();
  const back = (): void => setScreen('welcome');
  return (
    <EclipseBackdrop still={screen === 'device'}>
      {screen === 'welcome' && (
        <WelcomeScreen
          onCaregiver={() => setScreen('caregiver')}
          onSeniorDevice={() => setScreen('device')}
        />
      )}
      {screen === 'caregiver' && <CaregiverSignInScreen onBack={back} />}
      {screen === 'device' && <PairingScreen onBack={back} />}
    </EclipseBackdrop>
  );
}
