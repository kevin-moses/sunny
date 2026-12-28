export const BACKGROUND = '#FFF9E6';

interface PaletteEntry {
  name: string;
  color: string;
}

export const PALETTE: readonly PaletteEntry[] = [
  { name: 'Core', color: '#FFC300' },
  { name: 'Deep', color: '#FFB200' },
  { name: 'Bright', color: '#FFD000' },
  { name: 'Gold', color: '#FFBF00' },
];

export const colors = {
  text: '#121212',
  secondaryText: '#4D4D4D',
  onAccent: '#000000',
  accentText: '#8A5A00',
  ink: '#000000',
  surface: '#FFFFFF',
  overlayStrong: 'rgba(255,255,255,0.85)',
  overlayMedium: 'rgba(255,255,255,0.6)',
  overlayFaint: 'rgba(0,0,0,0.06)',
  overlayInk: 'rgba(0,0,0,0.9)',
  card: '#F3F3F1',
  separator: '#DBDBD8',
  success: '#1E7B34',
  seriousForeground: '#DB1B06',
  seriousBackground: '#FAE6E6',
  seriousSeparator: '#FDC2BC',
  moderateForeground: '#C2410C',
  moderateBackground: '#FFEDE3',
  moderateSeparator: '#FFCBAA',
} as const;

export const statusTones = {
  serious: {
    foreground: colors.seriousForeground,
    background: colors.seriousBackground,
    separator: colors.seriousSeparator,
  },
  moderate: {
    foreground: colors.moderateForeground,
    background: colors.moderateBackground,
    separator: colors.moderateSeparator,
  },
} as const;

export const ROUNDED_FONT = 'ui-rounded';

export const GRID = 4;
