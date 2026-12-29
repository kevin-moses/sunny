import { ACCENT_TEXT_ON_LIGHT, PALETTE } from '../colors';
import type * as RealTheme from '../ThemeProvider';

type MockTheme = Pick<
  ReturnType<typeof RealTheme.useTheme>,
  'accentColor' | 'accentTextColor' | 'cornerRadius' | 'buttonFontSize' | 'bodyFontSize'
>;

const theme: MockTheme = {
  accentColor: PALETTE[0].color,
  accentTextColor: ACCENT_TEXT_ON_LIGHT,
  cornerRadius: 12,
  buttonFontSize: 20,
  bodyFontSize: 17,
};

export function useTheme(): MockTheme {
  return theme;
}
