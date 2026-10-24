import { MD3DarkTheme, MD3LightTheme, useTheme, type MD3Theme } from 'react-native-paper';

// Material 3 color roles generated with Google's material-color-utilities
// (SchemeFidelity, seed #4355B9). "success" roles come from seed #2E7D32 (tonal spot).
const palettes = {
  light: {
    primary: '#293CA0',
    onPrimary: '#FFFFFF',
    primaryContainer: '#4355B9',
    onPrimaryContainer: '#D1D6FF',
    secondary: '#565C84',
    onSecondary: '#FFFFFF',
    secondaryContainer: '#C9CFFD',
    onSecondaryContainer: '#3E446B',
    tertiary: '#6F3800',
    onTertiary: '#FFFFFF',
    tertiaryContainer: '#924B00',
    onTertiaryContainer: '#FFCEAC',
    error: '#BA1A1A',
    onError: '#FFFFFF',
    errorContainer: '#FFDAD6',
    onErrorContainer: '#93000A',
    background: '#FBF8FF',
    onBackground: '#1A1B22',
    surface: '#FBF8FF',
    onSurface: '#1A1B22',
    surfaceVariant: '#E2E1F1',
    onSurfaceVariant: '#454652',
    outline: '#757684',
    outlineVariant: '#C5C5D4',
    shadow: '#000000',
    scrim: '#000000',
    inverseSurface: '#2F3037',
    inverseOnSurface: '#F2EFF9',
    inversePrimary: '#BAC3FF',
    surfaceContainerLowest: '#FFFFFF',
    surfaceContainerLow: '#F4F2FC',
    surfaceContainer: '#EFEDF6',
    surfaceContainerHigh: '#E9E7F0',
    surfaceContainerHighest: '#E3E1EA',
    success: '#0D631B',
    onSuccess: '#FFFFFF',
    successContainer: '#BCF0B4',
    onSuccessContainer: '#245024',
  },
  dark: {
    primary: '#BAC3FF',
    onPrimary: '#08218A',
    primaryContainer: '#4355B9',
    onPrimaryContainer: '#D1D6FF',
    secondary: '#BEC4F2',
    onSecondary: '#272E53',
    secondaryContainer: '#3E446B',
    onSecondaryContainer: '#DDE0FF',
    tertiary: '#FFB781',
    onTertiary: '#4E2500',
    tertiaryContainer: '#924B00',
    onTertiaryContainer: '#FFCEAC',
    error: '#FFB4AB',
    onError: '#690005',
    errorContainer: '#93000A',
    onErrorContainer: '#FFDAD6',
    background: '#121319',
    onBackground: '#E3E1EA',
    surface: '#121319',
    onSurface: '#E3E1EA',
    surfaceVariant: '#454652',
    onSurfaceVariant: '#C5C5D4',
    outline: '#8F909E',
    outlineVariant: '#454652',
    shadow: '#000000',
    scrim: '#000000',
    inverseSurface: '#E3E1EA',
    inverseOnSurface: '#2F3037',
    inversePrimary: '#4355B9',
    surfaceContainerLowest: '#0D0E14',
    surfaceContainerLow: '#1A1B22',
    surfaceContainer: '#1F1F26',
    surfaceContainerHigh: '#292930',
    surfaceContainerHighest: '#34343B',
    success: '#88D982',
    onSuccess: '#003909',
    successContainer: '#245024',
    onSuccessContainer: '#BCF0B4',
  },
};

type Palette = typeof palettes.light;

function mix(base: string, tint: string, amount: number) {
  const channel = (hex: string, index: number) => parseInt(hex.slice(1 + index * 2, 3 + index * 2), 16);
  const value = [0, 1, 2].map((index) =>
    Math.round(channel(base, index) * (1 - amount) + channel(tint, index) * amount),
  );
  return `#${value.map((part) => part.toString(16).padStart(2, '0')).join('')}`;
}

function buildTheme(base: MD3Theme, palette: Palette, dark: boolean) {
  return {
    ...base,
    dark,
    roundness: 5,
    colors: {
      ...base.colors,
      ...palette,
      // Paper's tonal elevation: the surface tinted with primary.
      elevation: {
        level0: 'transparent',
        level1: mix(palette.surface, palette.primary, 0.05),
        level2: mix(palette.surface, palette.primary, 0.08),
        level3: mix(palette.surface, palette.primary, 0.11),
        level4: mix(palette.surface, palette.primary, 0.12),
        level5: mix(palette.surface, palette.primary, 0.14),
      },
      surfaceDisabled: `${palette.onSurface}1F`,
      onSurfaceDisabled: `${palette.onSurface}61`,
      backdrop: 'rgba(46, 48, 56, 0.4)',
    },
  };
}

export const lightTheme = buildTheme(MD3LightTheme, palettes.light, false);
export const darkTheme = buildTheme(MD3DarkTheme, palettes.dark, true);
export type AppTheme = typeof lightTheme;

export const useAppTheme = () => useTheme<AppTheme>();

export { palettes };
