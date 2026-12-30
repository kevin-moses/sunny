import { requireNativeView } from 'expo';
import type { ViewProps } from 'react-native';

export interface EclipseViewProps extends ViewProps {
  animated: boolean;
}

export default requireNativeView<EclipseViewProps>('SunnySun');
