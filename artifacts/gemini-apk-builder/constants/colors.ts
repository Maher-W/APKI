import { palettes } from './theme';

/**
 * Simple color tokens for screens rendered outside the Paper theme provider
 * (the error fallback and the not-found screen). Screens inside the app use
 * useAppTheme() from constants/theme instead.
 */
function tokens(palette: typeof palettes.light) {
  return {
    text: palette.onSurface,
    tint: palette.primary,
    background: palette.surface,
    foreground: palette.onSurface,
    card: palette.surfaceContainerLow,
    cardForeground: palette.onSurface,
    primary: palette.primary,
    primaryForeground: palette.onPrimary,
    secondary: palette.secondaryContainer,
    secondaryForeground: palette.onSecondaryContainer,
    muted: palette.surfaceContainerHigh,
    mutedForeground: palette.onSurfaceVariant,
    accent: palette.secondaryContainer,
    accentForeground: palette.onSecondaryContainer,
    destructive: palette.error,
    destructiveForeground: palette.onError,
    border: palette.outlineVariant,
    input: palette.outlineVariant,
  };
}

const colors = {
  light: tokens(palettes.light),
  dark: tokens(palettes.dark),
  radius: 20,
};

export default colors;
