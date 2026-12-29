export const BACKGROUND = '#FFF9E6';

export const CORE_YELLOW = '#FFC300';

export const PALETTE = [
  { name: 'Core yellow', color: CORE_YELLOW },
  { name: 'Deep amber', color: '#FFB200' },
  { name: 'Bright lemon', color: '#FFD000' },
  { name: 'Gold', color: '#FFBF00' },
] as const;

export type PaletteEntry = (typeof PALETTE)[number];

export const ACCENT_TEXT_ON_LIGHT = '#8A5A00';

export const colors = {
  text: '#121212',
  secondaryText: '#4D4D4D',
  onAccent: '#000000',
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

export function withAlpha(hex: string, alpha: number): string {
  const byte = Math.round(alpha * 255)
    .toString(16)
    .padStart(2, '0');
  return `${hex}${byte.toUpperCase()}`;
}

export const night = {
  ground: '#000000',
  text: BACKGROUND,
  secondaryText: '#DDD8C8',
  placeholder: '#A8A499',
  outline: '#8C887D',
  error: '#FFA99E',
  backing: withAlpha('#000000', 0.7),
} as const;

export const ROUNDED_FONT = 'ui-rounded';

export const GRID = 4;

export const FORM_WIDTH = { maxWidth: 420, width: '100%' } as const;
